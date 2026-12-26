import { Duration, Names, Stack, Token, TokenComparison, Tokenization } from 'aws-cdk-lib';
import {
  CfnRule,
  EventField,
  RuleTargetInput,
  type IRuleRef,
  type IRuleTarget,
  type RuleTargetConfig,
  type RuleTargetInputProperties,
} from 'aws-cdk-lib/aws-events';
import { Effect, PolicyStatement, ServicePrincipal } from 'aws-cdk-lib/aws-iam';
import type { IFunction } from 'aws-cdk-lib/aws-lambda';
import type { ITopic } from 'aws-cdk-lib/aws-sns';
import type { IQueue } from 'aws-cdk-lib/aws-sqs';
import { Construct, type Node } from 'constructs';
import { LambdaFailureDetector } from 'lambda-failure-detector';
import { LambdaSaturationDetector } from 'lambda-saturation-detector';
import { SnsPublishFunction } from './funcs/sns-publish-function';
import {
  PUBLISH_MESSAGE_ATTRIBUTE_DATA_TYPE_FIELD,
  PUBLISH_MESSAGE_ATTRIBUTE_NAME_FIELD,
  PUBLISH_MESSAGE_ATTRIBUTES_FIELD,
  PUBLISH_MESSAGE_ATTRIBUTE_VALUE_FIELD,
  PUBLISH_MESSAGE_DEDUPLICATION_ID_FIELD,
  PUBLISH_MESSAGE_FIELD,
  PUBLISH_MESSAGE_GROUP_ID_FIELD,
  PUBLISH_MESSAGE_STRUCTURE_FIELD,
  PUBLISH_SUBJECT_FIELD,
  PUBLISH_TOPIC_ARN_FIELD,
  PUBLISHER_TIMEOUT_SECONDS,
  SNS_FIFO_ID_MAX_LENGTH,
  SNS_MESSAGE_ATTRIBUTE_DATA_TYPE_NUMBER,
  SNS_MESSAGE_ATTRIBUTE_DATA_TYPE_STRING,
  SNS_MESSAGE_ATTRIBUTE_NAME_MAX_LENGTH,
  SNS_MESSAGE_ATTRIBUTE_RESERVED_PREFIX_AMAZON,
  SNS_MESSAGE_ATTRIBUTE_RESERVED_PREFIX_AWS,
  SNS_MESSAGE_STRUCTURE_DEFAULT_KEY,
  SNS_MESSAGE_STRUCTURE_JSON,
  SNS_SUBJECT_MAX_LENGTH,
} from './settings/consts';

const PUBLISHER_LAMBDA_PURPOSE = 'EventEmailNotifier';

/** Invocation timeout. Duration alarms use this same value. */
const PUBLISHER_TIMEOUT = Duration.seconds(PUBLISHER_TIMEOUT_SECONDS);

/** p95 Duration alarm fires at this fraction of {@link PUBLISHER_TIMEOUT}. */
const DURATION_P95_TIMEOUT_RATIO = 0.8;

/** p99 Duration alarm fires at this fraction of {@link PUBLISHER_TIMEOUT}. */
const DURATION_P99_TIMEOUT_RATIO = 0.9;

/**
 * EventBridge predefined variable for the full event JSON.
 * Valid only as a JSON value inside an input template.
 */
const EVENT_JSON_VARIABLE = '<aws.events.event.json>';

/** Control characters forbidden in SNS Subject (line breaks and other Cc). */
const CONTROL_CHARACTER_PATTERN = /[\u0000-\u001F\u007F-\u009F]/g;

/** Characters allowed in an SNS message attribute name. */
const MESSAGE_ATTRIBUTE_NAME_PATTERN = /^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*$/;

/**
 * SNS message attribute data type accepted by {@link EventEmailNotifier}.
 */
export type EventEmailNotifierMessageAttributeDataType =
  | typeof SNS_MESSAGE_ATTRIBUTE_DATA_TYPE_STRING
  | typeof SNS_MESSAGE_ATTRIBUTE_DATA_TYPE_NUMBER;

/**
 * One SNS message attribute used for subscription filtering.
 */
export interface EventEmailNotifierMessageAttribute {
  /**
   * Attribute name. Must follow SNS message attribute name rules.
   */
  readonly name: string;

  /**
   * Attribute value.
   *
   * A string or number is embedded in the target input. An event path such as
   * `events.EventField.fromPath('$.detail-type')` or a `RuleTargetInput` is
   * resolved by the EventBridge input transformer on each event.
   */
  readonly value: string | number | RuleTargetInput;

  /**
   * SNS data type.
   *
   * @default String
   */
  readonly dataType?: EventEmailNotifierMessageAttributeDataType;
}

/**
 * Properties for {@link EventEmailNotifier}.
 */
export interface EventEmailNotifierProps {
  /**
   * Email subject used when publishing to SNS.
   *
   * A string is sanitized when the stack is synthesized: control characters
   * (including newlines) are removed and the value is truncated to
   * {@link SNS_SUBJECT_MAX_LENGTH} characters.
   *
   * An event value is sent through the input transformer and sanitized when
   * the publisher Lambda runs. Use `events.EventField.fromPath('$.detail.state')`
   * or `events.RuleTargetInput.fromEventPath('$.detail.state')`.
   * `events.RuleTargetInput.fromText` sets a static subject.
   * The value that reaches the Lambda must be a string. An object fails that invocation.
   */
  readonly subject: string | RuleTargetInput;

  /**
   * Message body published to SNS.
   *
   * The Lambda receives this value as the `message` field and publishes it.
   * Strings are published as-is. Other values are JSON-serialized.
   *
   * @default the entire EventBridge event
   */
  readonly message?: RuleTargetInput;

  /**
   * SNS message attributes published with the message.
   *
   * Subscription filter policies can match these attributes. Each value is a
   * string, a number, or a `RuleTargetInput` taken from the event.
   *
   * @default - no message attributes
   */
  readonly messageAttributes?: readonly EventEmailNotifierMessageAttribute[];

  /**
   * SNS `MessageStructure` used when publishing.
   *
   * Set to `json` to send a protocol-specific body. `message` must then be a
   * JSON object with a string `default` key. Other keys such as `email` can
   * carry a different body for that protocol.
   *
   * @default - SNS uses the same body for every protocol
   */
  readonly messageStructure?: typeof SNS_MESSAGE_STRUCTURE_JSON;

  /**
   * FIFO topic message group.
   *
   * Required when the topic is FIFO. A string is embedded in the target input.
   * An event path or `RuleTargetInput` is resolved on each event.
   *
   * @default - omitted for a standard topic
   */
  readonly messageGroupId?: string | RuleTargetInput;

  /**
   * FIFO topic deduplication id.
   *
   * Optional when the topic has content-based deduplication. A string is
   * embedded in the target input. An event path or `RuleTargetInput` is
   * resolved on each event.
   *
   * @default - omitted; SNS uses content-based deduplication when that is enabled
   */
  readonly messageDeduplicationId?: string | RuleTargetInput;

  /**
   * SQS queue used as the EventBridge target dead-letter queue.
   *
   * The queue must be in the same region as the rule. In the same account,
   * EventBridge is granted `sqs:SendMessage` on that queue. A queue in another
   * account needs that permission on the queue policy.
   *
   * @default - no dead-letter queue
   */
  readonly deadLetterQueue?: IQueue;

  /**
   * Maximum age of an event for EventBridge retries to this target.
   *
   * @default Duration.hours(24)
   */
  readonly maxEventAge?: Duration;

  /**
   * Maximum number of EventBridge retry attempts for this target.
   *
   * @default 185
   */
  readonly retryAttempts?: number;

  /**
   * Opt-in CloudWatch alarms for publisher Lambda failures.
   *
   * @default - no failure alarms
   */
  readonly failureDetection?: EventEmailNotifierFailureDetectionProps;

  /**
   * Opt-in CloudWatch alarms when publisher duration nears the function timeout.
   *
   * @default - no saturation alarms
   */
  readonly saturationDetection?: EventEmailNotifierSaturationDetectionProps;
}

/**
 * Opt-in failure detection for {@link EventEmailNotifier}.
 */
export interface EventEmailNotifierFailureDetectionProps {
  /**
   * Create `Errors` and `Throttles` alarms for the publisher Lambda.
   *
   * @default false
   */
  readonly enabled?: boolean;

  /**
   * Existing SNS topic notified when a failure alarm enters ALARM.
   *
   * The construct does not create a topic. Omit it to leave the alarms without an action.
   *
   * @default - no alarm action
   */
  readonly alarmTopic?: ITopic;
}

/**
 * Opt-in saturation detection for {@link EventEmailNotifier}.
 */
export interface EventEmailNotifierSaturationDetectionProps {
  /**
   * Create p95 and p99 Duration alarms for the publisher Lambda.
   *
   * @default false
   */
  readonly enabled?: boolean;

  /**
   * Existing SNS topic notified when a saturation alarm enters ALARM.
   *
   * The construct does not create a topic. Omit it to leave the alarms without an action.
   *
   * @default - no alarm action
   */
  readonly alarmTopic?: ITopic;
}

/**
 * Sanitize a string for use as an SNS email Subject.
 *
 * Removes control characters (including newlines) and truncates to
 * {@link SNS_SUBJECT_MAX_LENGTH} characters.
 *
 * @param subject - Candidate subject text
 * @returns Sanitized subject safe for SNS Publish
 */
export const sanitizeSnsSubject = (subject: string): string => {
  const withoutControls = subject.replace(CONTROL_CHARACTER_PATTERN, '');
  return withoutControls.slice(0, SNS_SUBJECT_MAX_LENGTH);
};

/**
 * EventBridge rule target that emails via SNS with a custom subject.
 *
 * EventBridge cannot customize the SNS email subject when SNS is the direct
 * target (it stays "AWS Notification Message"). This target routes through
 * Lambda so Publish can set Subject.
 *
 * The Lambda event is `{ topicArn, subject, message }` built with an input
 * transformer. Optional `messageAttributes`, `messageStructure`,
 * `messageGroupId`, and `messageDeduplicationId` are included when set.
 * Static subjects are checked at synthesis. Subjects taken from the event
 * are checked on each invocation.
 *
 * CDK keeps one publisher Lambda per stack for this publisher's uuid.
 * Every target in that stack invokes it, and the target input carries
 * that target's topic and subject.
 *
 * Email subscriptions are not created here; manage them in the console or API.
 * This target does not change the topic resource policy.
 *
 * @example
 * rule.addTarget(new EventEmailNotifier(topic, {
 *   subject: 'Pipeline failed',
 *   message: events.RuleTargetInput.fromText('Check CodePipeline'),
 * }));
 */
export class EventEmailNotifier implements IRuleTarget {
  private readonly topic: ITopic;
  private readonly props: EventEmailNotifierProps;

  /**
   * @param topic - SNS topic used for email delivery
   * @param props - Subject, message, attributes, structure, FIFO ids, retry / DLQ, and optional detection
   * @throws Error when a string subject is empty after sanitization, or is an unresolved token that is not an event path
   * @throws Error when a message attribute name, data type, or static value is invalid
   * @throws Error when `messageStructure` is set and is not `json`, or when `json` is set without `message`
   * @throws Error when FIFO ids do not match the topic, or a static FIFO id is empty or too long
   */
  constructor(topic: ITopic, props: EventEmailNotifierProps) {
    this.topic = topic;
    this.props = props;
    ensureSubjectAtConstruction(props.subject);
    ensureMessageAttributes(props.messageAttributes);
    ensureMessageStructure(props.messageStructure, props.message);
    ensureFifoPublishProps(topic, props);
  }

  /**
   * Bind this notifier as an EventBridge rule target (Lambda → SNS Publish).
   *
   * The target input is an object with `topicArn`, `subject`, and `message`.
   * `messageAttributes`, `messageStructure`, `messageGroupId`, and `messageDeduplicationId` are included when those props are set.
   * The publisher Lambda is a CDK singleton function, shared per stack by a
   * fixed uuid. Each bind declares it under the rule, named after the target
   * `id`; that declaration does not add a resource.
   *
   * @param rule - Rule that will invoke the publisher Lambda
   * @param id - EventBridge target id from the rule, used to name the publisher declaration
   * @returns Rule target configuration including retry / DLQ settings
   * @throws Error when a static subject is empty after sanitization
   * @throws Error when the subject, message, or a message attribute value is not text, an event path, or an object input
   * @throws Error when two input fields reuse an input path key for different paths
   * @throws Error when `messageStructure` is `json` and a static `message` is not a JSON object with `default`
   * @throws Error when a FIFO id is not text, an event path, or an object input
   * @throws Error when `deadLetterQueue` is in a different region from the rule
   */
  public bind(rule: IRuleRef, id?: string): RuleTargetConfig {
    const subject = resolveSubject(rule, this.topic, this.props.subject);
    const handler = publisherFunction(rule, this.topic, id);
    grantTopicPublish(handler, this.topic);
    addLambdaInvokePermission(rule, handler);
    addFailureDetection(resolutionStack(rule, this.topic), handler, this.props.failureDetection);
    addSaturationDetection(resolutionStack(rule, this.topic), handler, this.props.saturationDetection);

    if (this.props.deadLetterQueue !== undefined) {
      addDeadLetterQueuePolicy(rule, this.props.deadLetterQueue);
    }

    return {
      ...bindRetryAndDlqConfig(this.props),
      arn: handler.functionArn,
      input: new PublisherEventInput(
        this.topic,
        subject,
        this.props.message,
        this.props.messageAttributes,
        this.props.messageStructure,
        this.props.messageGroupId,
        this.props.messageDeduplicationId,
      ),
      targetResource: handler,
    };
  }
}

interface InputFragment {
  readonly json: string;
  readonly paths: { [key: string]: string };
}

/**
 * Target input `{ topicArn, subject, message }` for the publisher Lambda.
 */
class PublisherEventInput extends RuleTargetInput {
  private readonly topic: ITopic;
  private readonly subject: RuleTargetInput;
  private readonly message: RuleTargetInput | undefined;
  private readonly messageAttributes: readonly EventEmailNotifierMessageAttribute[] | undefined;
  private readonly messageStructure: typeof SNS_MESSAGE_STRUCTURE_JSON | undefined;
  private readonly messageGroupId: string | RuleTargetInput | undefined;
  private readonly messageDeduplicationId: string | RuleTargetInput | undefined;

  constructor(
    topic: ITopic,
    subject: RuleTargetInput,
    message: RuleTargetInput | undefined,
    messageAttributes: readonly EventEmailNotifierMessageAttribute[] | undefined,
    messageStructure: typeof SNS_MESSAGE_STRUCTURE_JSON | undefined,
    messageGroupId: string | RuleTargetInput | undefined,
    messageDeduplicationId: string | RuleTargetInput | undefined,
  ) {
    super();
    this.topic = topic;
    this.subject = subject;
    this.message = message;
    this.messageAttributes = messageAttributes;
    this.messageStructure = messageStructure;
    this.messageGroupId = messageGroupId;
    this.messageDeduplicationId = messageDeduplicationId;
  }

  public bind(rule: IRuleRef): RuleTargetInputProperties {
    return bindPublisherInput(
      rule,
      this.topic,
      this.subject,
      this.message,
      this.messageAttributes,
      this.messageStructure,
      this.messageGroupId,
      this.messageDeduplicationId,
    );
  }
}

/**
 * Reject FIFO publish ids that do not match the topic or a static SNS limit.
 */
const ensureFifoPublishProps = (topic: ITopic, props: EventEmailNotifierProps): void => {
  const hasFifoId = props.messageGroupId !== undefined || props.messageDeduplicationId !== undefined;

  if (topic.fifo === true && props.messageGroupId === undefined) {
    throw new Error('messageGroupId is required for a FIFO topic');
  }

  if (topic.fifo === false && hasFifoId) {
    throw new Error('messageGroupId and messageDeduplicationId are only valid for a FIFO topic');
  }

  ensureStaticFifoId(props.messageGroupId, 'messageGroupId');
  ensureStaticFifoId(props.messageDeduplicationId, 'messageDeduplicationId');
};

/**
 * Reject a static FIFO id that SNS cannot publish.
 */
const ensureStaticFifoId = (
  value: string | RuleTargetInput | undefined,
  fieldName: string,
): void => {
  if (value === undefined || value instanceof RuleTargetInput) {
    return;
  }

  if (eventFieldPath(value) !== undefined) {
    return;
  }

  if (Token.isUnresolved(value)) {
    throw new Error(`${fieldName} must be a string or an event path`);
  }

  if (value.length === 0 || value.length > SNS_FIFO_ID_MAX_LENGTH) {
    throw new Error(`${fieldName} must be a non-empty string of at most ${SNS_FIFO_ID_MAX_LENGTH} characters`);
  }
};

/**
 * Reject a message structure that SNS cannot publish, and json without a message.
 */
const ensureMessageStructure = (
  messageStructure: typeof SNS_MESSAGE_STRUCTURE_JSON | undefined,
  message: RuleTargetInput | undefined,
): void => {
  if (messageStructure === undefined) {
    return;
  }

  if (messageStructure !== SNS_MESSAGE_STRUCTURE_JSON) {
    throw new Error('messageStructure must be json');
  }

  if (message === undefined) {
    throw new Error('message is required when messageStructure is json');
  }
};

/**
 * Reject a static json message that is not an object with a string default key.
 */
const ensureStaticJsonMessage = (
  messageStructure: typeof SNS_MESSAGE_STRUCTURE_JSON | undefined,
  fragment: InputFragment,
): void => {
  if (messageStructure !== SNS_MESSAGE_STRUCTURE_JSON) {
    return;
  }

  if (fragmentNeedsTemplate(fragment) || Token.isUnresolved(fragment.json)) {
    return;
  }

  const parsed = parseJsonValue(fragment.json);
  if (typeof parsed === 'string') {
    ensureJsonMessageBody(parsed);
    return;
  }

  ensureJsonMessageObject(parsed);
};

/**
 * Reject a JSON text body that SNS cannot publish with MessageStructure json.
 */
const ensureJsonMessageBody = (message: string): void => {
  const parsed = parseJsonValue(message);
  if (parsed === undefined) {
    throw new Error('message must be a JSON object with default when messageStructure is json');
  }

  ensureJsonMessageObject(parsed);
};

/**
 * Reject a parsed value that is not an object with a string default key.
 */
const ensureJsonMessageObject = (value: unknown): void => {
  if (!isJsonMessageObject(value) || typeof value[SNS_MESSAGE_STRUCTURE_DEFAULT_KEY] !== 'string') {
    throw new Error('message must be a JSON object with default when messageStructure is json');
  }
};

/**
 * True when the value is a JSON object rather than an array or null.
 */
const isJsonMessageObject = (value: unknown): value is Record<string, unknown> => {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
};

/**
 * Reject string subjects that cannot be checked at construction.
 */
const ensureSubjectAtConstruction = (subject: string | RuleTargetInput): void => {
  if (typeof subject !== 'string') {
    return;
  }

  if (eventFieldPath(subject) !== undefined) {
    return;
  }

  ensureStaticSubject(subject);
};

/**
 * Reject message attributes that cannot be published.
 */
const ensureMessageAttributes = (
  attributes: readonly EventEmailNotifierMessageAttribute[] | undefined,
): void => {
  if (attributes === undefined) {
    return;
  }

  const seen = new Set<string>();
  for (const attribute of attributes) {
    ensureMessageAttributeName(attribute.name, seen);
    ensureMessageAttributeDataType(attribute.dataType);
    ensureStaticMessageAttributeValue(attribute);
  }
};

/**
 * Reject an empty, reserved, repeated, or malformed attribute name.
 */
const ensureMessageAttributeName = (name: string, seen: Set<string>): void => {
  if (!isMessageAttributeName(name)) {
    throw new Error('messageAttributes name must be a valid SNS attribute name');
  }

  if (seen.has(name)) {
    throw new Error('messageAttributes name must be unique');
  }

  seen.add(name);
};

/**
 * True when the name follows SNS message attribute rules.
 */
const isMessageAttributeName = (name: string): boolean => {
  if (name.length === 0 || name.length > SNS_MESSAGE_ATTRIBUTE_NAME_MAX_LENGTH) {
    return false;
  }

  if (!MESSAGE_ATTRIBUTE_NAME_PATTERN.test(name)) {
    return false;
  }

  const lowered = name.toLowerCase();
  return !lowered.startsWith(SNS_MESSAGE_ATTRIBUTE_RESERVED_PREFIX_AWS)
    && !lowered.startsWith(SNS_MESSAGE_ATTRIBUTE_RESERVED_PREFIX_AMAZON);
};

/**
 * Reject a data type outside String and Number.
 */
const ensureMessageAttributeDataType = (
  dataType: EventEmailNotifierMessageAttributeDataType | undefined,
): void => {
  if (dataType === undefined) {
    return;
  }

  if (
    dataType !== SNS_MESSAGE_ATTRIBUTE_DATA_TYPE_STRING
    && dataType !== SNS_MESSAGE_ATTRIBUTE_DATA_TYPE_NUMBER
  ) {
    throw new Error('messageAttributes dataType must be String or Number');
  }
};

/**
 * Reject a static Number value that SNS cannot publish, and a non-finite number.
 */
const ensureStaticMessageAttributeValue = (
  attribute: EventEmailNotifierMessageAttribute,
): void => {
  const value = attribute.value;
  if (value instanceof RuleTargetInput) {
    return;
  }

  if (typeof value === 'string' && eventFieldPath(value) !== undefined) {
    return;
  }

  if (typeof value === 'string' && Token.isUnresolved(value)) {
    throw new Error('messageAttributes value must be a string, a number, or an event path');
  }

  if (typeof value === 'number' && !Number.isFinite(value)) {
    throw new Error('messageAttributes value must be a finite number');
  }

  if (resolvedMessageAttributeDataType(attribute) !== SNS_MESSAGE_ATTRIBUTE_DATA_TYPE_NUMBER) {
    return;
  }

  if (!isMessageAttributeNumber(value)) {
    throw new Error('messageAttributes value must be a finite number');
  }
};

/**
 * True when a Number attribute can be sent as SNS StringValue.
 */
const isMessageAttributeNumber = (value: string | number): boolean => {
  if (typeof value === 'number') {
    return Number.isFinite(value);
  }

  if (typeof value !== 'string' || value.length === 0 || value.trim() !== value) {
    return false;
  }

  return Number.isFinite(Number(value));
};

/**
 * Data type written into the publisher payload.
 */
const resolvedMessageAttributeDataType = (
  attribute: EventEmailNotifierMessageAttribute,
): EventEmailNotifierMessageAttributeDataType => {
  return attribute.dataType ?? SNS_MESSAGE_ATTRIBUTE_DATA_TYPE_STRING;
};

/**
 * Reject unresolved tokens and subjects that sanitize to empty.
 */
const ensureStaticSubject = (subject: string): void => {
  if (Token.isUnresolved(subject)) {
    throw new Error('subject must be a string or an event path');
  }

  if (sanitizeSnsSubject(subject).length === 0) {
    throw new Error(
      'subject must contain at least one non-control character after sanitization',
    );
  }
};

/**
 * Event path stored inside an `EventField.fromPath` token, if this string is one.
 */
const eventFieldPath = (value: string): string | undefined => {
  const resolvable = Tokenization.reverse(value, { failConcat: false });
  if (!(resolvable instanceof EventField)) {
    return undefined;
  }

  return resolvable.path;
};

const textSubject = (subject: string): RuleTargetInput => {
  const sanitized = sanitizeSnsSubject(subject);
  if (sanitized.length === 0) {
    throw new Error(
      'subject must contain at least one non-control character after sanitization',
    );
  }

  return RuleTargetInput.fromText(sanitized);
};

const pathSubject = (path: string): RuleTargetInput => {
  return RuleTargetInput.fromEventPath(path);
};

/**
 * Normalize a subject to a `RuleTargetInput`.
 *
 * Plain strings and static text are sanitized here. A single event path stays
 * a path so the Lambda sees the value extracted at delivery time.
 */
const resolveSubject = (
  rule: IRuleRef,
  topic: ITopic,
  subject: string | RuleTargetInput,
): RuleTargetInput => {
  if (typeof subject === 'string') {
    const path = eventFieldPath(subject);
    if (path !== undefined) {
      return pathSubject(path);
    }

    ensureStaticSubject(subject);
    return textSubject(subject);
  }

  const stack = resolutionStack(rule, topic);
  const bound = subject.bind(rule);

  if (bound.inputPath !== undefined) {
    return pathSubject(bound.inputPath);
  }

  const materializedInput = materializeInput(stack, bound.input);
  const pathCount = Object.keys(bound.inputPathsMap ?? {}).length;
  if (materializedInput !== undefined && !Token.isUnresolved(materializedInput) && pathCount === 0) {
    const parsed = parseJsonValue(materializedInput);
    if (typeof parsed === 'string') {
      return textSubject(parsed);
    }
  }

  const materializedTemplate = materializeInput(stack, bound.inputTemplate);
  const lonePath = loneEventPath(bound.inputPathsMap, materializedTemplate);
  if (lonePath !== undefined) {
    return pathSubject(lonePath);
  }

  return subject;
};

/**
 * One event path when the template is only that placeholder.
 */
const loneEventPath = (
  paths: { [key: string]: string } | undefined,
  template: string | undefined,
): string | undefined => {
  if (paths === undefined || template === undefined || Token.isUnresolved(template)) {
    return undefined;
  }

  const keys = Object.keys(paths);
  if (keys.length !== 1) {
    return undefined;
  }

  const key = keys[0];
  if (template !== `<${key}>` && template !== `"<${key}>"`) {
    return undefined;
  }

  return paths[key];
};

/**
 * Build the publisher event. Path values stay unquoted so EventBridge can
 * quote strings and embed objects. Literal text is already JSON.
 */
const bindPublisherInput = (
  rule: IRuleRef,
  topic: ITopic,
  subject: RuleTargetInput,
  message: RuleTargetInput | undefined,
  messageAttributes: readonly EventEmailNotifierMessageAttribute[] | undefined,
  messageStructure: typeof SNS_MESSAGE_STRUCTURE_JSON | undefined,
  messageGroupId: string | RuleTargetInput | undefined,
  messageDeduplicationId: string | RuleTargetInput | undefined,
): RuleTargetInputProperties => {
  const stack = resolutionStack(rule, topic);
  const subjectFragment = sanitizeConstantSubjectFragment(
    bindInputFragment(rule, stack, subject, PUBLISH_SUBJECT_FIELD),
  );
  const messageFragment = message === undefined
    ? { json: EVENT_JSON_VARIABLE, paths: {} }
    : bindInputFragment(rule, stack, message, PUBLISH_MESSAGE_FIELD);
  ensureStaticJsonMessage(messageStructure, messageFragment);
  const attributesFragment = bindMessageAttributesFragment(rule, stack, messageAttributes);
  const groupFragment = bindOptionalFifoId(rule, stack, messageGroupId, PUBLISH_MESSAGE_GROUP_ID_FIELD);
  const dedupFragment = bindOptionalFifoId(
    rule,
    stack,
    messageDeduplicationId,
    PUBLISH_MESSAGE_DEDUPLICATION_ID_FIELD,
  );
  const topicJson = stack.toJsonString(topic.topicArn);
  const fields = [
    `"${PUBLISH_TOPIC_ARN_FIELD}":${topicJson}`,
    `"${PUBLISH_SUBJECT_FIELD}":${subjectFragment.json}`,
    `"${PUBLISH_MESSAGE_FIELD}":${messageFragment.json}`,
  ];
  if (attributesFragment !== undefined) {
    fields.push(`"${PUBLISH_MESSAGE_ATTRIBUTES_FIELD}":${attributesFragment.json}`);
  }

  if (messageStructure === SNS_MESSAGE_STRUCTURE_JSON) {
    fields.push(`"${PUBLISH_MESSAGE_STRUCTURE_FIELD}":${JSON.stringify(messageStructure)}`);
  }

  if (groupFragment !== undefined) {
    fields.push(`"${PUBLISH_MESSAGE_GROUP_ID_FIELD}":${groupFragment.json}`);
  }

  if (dedupFragment !== undefined) {
    fields.push(`"${PUBLISH_MESSAGE_DEDUPLICATION_ID_FIELD}":${dedupFragment.json}`);
  }

  const envelope = `{${fields.join(',')}}`;
  const inputPathsMap = mergePathMaps([
    { field: PUBLISH_SUBJECT_FIELD, paths: subjectFragment.paths },
    { field: PUBLISH_MESSAGE_FIELD, paths: messageFragment.paths },
    { field: PUBLISH_MESSAGE_ATTRIBUTES_FIELD, paths: attributesFragment?.paths ?? {} },
    { field: PUBLISH_MESSAGE_GROUP_ID_FIELD, paths: groupFragment?.paths ?? {} },
    { field: PUBLISH_MESSAGE_DEDUPLICATION_ID_FIELD, paths: dedupFragment?.paths ?? {} },
  ]);
  const fragments = [
    subjectFragment,
    messageFragment,
    attributesFragment,
    groupFragment,
    dedupFragment,
  ].filter((fragment): fragment is InputFragment => fragment !== undefined);

  if (fragments.every((fragment) => !fragmentNeedsTemplate(fragment))) {
    return { input: envelope };
  }

  if (Object.keys(inputPathsMap).length === 0) {
    return { inputTemplate: envelope };
  }

  return {
    inputTemplate: envelope,
    inputPathsMap,
  };
};

/**
 * Build the messageAttributes JSON array and its path map.
 */
const bindMessageAttributesFragment = (
  rule: IRuleRef,
  stack: Stack,
  attributes: readonly EventEmailNotifierMessageAttribute[] | undefined,
): InputFragment | undefined => {
  if (attributes === undefined || attributes.length === 0) {
    return undefined;
  }

  const items: string[] = [];
  const pathMaps: { field: string; paths: { [key: string]: string } }[] = [];

  attributes.forEach((attribute, index) => {
    const fieldName = `${PUBLISH_MESSAGE_ATTRIBUTES_FIELD}${index}`;
    const valueFragment = bindMessageAttributeValue(rule, stack, attribute.value, fieldName);
    pathMaps.push({ field: fieldName, paths: valueFragment.paths });
    items.push([
      `{"${PUBLISH_MESSAGE_ATTRIBUTE_NAME_FIELD}":${JSON.stringify(attribute.name)}`,
      `"${PUBLISH_MESSAGE_ATTRIBUTE_DATA_TYPE_FIELD}":${JSON.stringify(resolvedMessageAttributeDataType(attribute))}`,
      `"${PUBLISH_MESSAGE_ATTRIBUTE_VALUE_FIELD}":${valueFragment.json}}`,
    ].join(','));
  });

  return {
    json: `[${items.join(',')}]`,
    paths: mergePathMaps(pathMaps),
  };
};

/**
 * Turn an optional FIFO id into a JSON fragment.
 */
const bindOptionalFifoId = (
  rule: IRuleRef,
  stack: Stack,
  value: string | RuleTargetInput | undefined,
  fieldName: string,
): InputFragment | undefined => {
  if (value === undefined) {
    return undefined;
  }

  if (typeof value === 'string') {
    const path = eventFieldPath(value);
    if (path !== undefined) {
      return bindInputFragment(rule, stack, RuleTargetInput.fromEventPath(path), fieldName);
    }

    return { json: JSON.stringify(value), paths: {} };
  }

  if (value instanceof RuleTargetInput) {
    return bindInputFragment(rule, stack, value, fieldName);
  }

  throw new Error(`${fieldName} must be a string, an event path, or an event input`);
};

/**
 * Turn one attribute value into a JSON fragment.
 */
const bindMessageAttributeValue = (
  rule: IRuleRef,
  stack: Stack,
  value: string | number | RuleTargetInput,
  fieldName: string,
): InputFragment => {
  if (typeof value === 'number') {
    return { json: JSON.stringify(value), paths: {} };
  }

  if (typeof value === 'string') {
    const path = eventFieldPath(value);
    if (path !== undefined) {
      return bindInputFragment(rule, stack, RuleTargetInput.fromEventPath(path), fieldName);
    }

    return { json: JSON.stringify(value), paths: {} };
  }

  if (value instanceof RuleTargetInput) {
    return bindInputFragment(rule, stack, value, fieldName);
  }

  throw new Error('messageAttributes value must be a string, a number, or an event input');
};

/**
 * Turn one subject or message input into a JSON fragment and its path map.
 */
const bindInputFragment = (
  rule: IRuleRef,
  stack: Stack,
  input: RuleTargetInput,
  fieldName: string,
): InputFragment => {
  const bound = input.bind(rule);

  if (bound.inputPath !== undefined) {
    return {
      json: `<${fieldName}>`,
      paths: { [fieldName]: bound.inputPath },
    };
  }

  const materializedInput = materializeInput(stack, bound.input);
  const pathCount = Object.keys(bound.inputPathsMap ?? {}).length;
  if (materializedInput !== undefined && !Token.isUnresolved(materializedInput) && pathCount === 0) {
    return { json: materializedInput, paths: {} };
  }

  const template = materializeInput(stack, bound.inputTemplate) ?? materializedInput;
  if (template === undefined) {
    throw new Error(`${fieldName} must be text, an event path, or an object input`);
  }

  return prefixResolvedPathKeys(template, bound.inputPathsMap ?? {}, `${fieldName}_`);
};

/**
 * Re-sanitize static JSON strings. Path-based subjects are sanitized at runtime.
 */
const sanitizeConstantSubjectFragment = (fragment: InputFragment): InputFragment => {
  if (Object.keys(fragment.paths).length > 0 || Token.isUnresolved(fragment.json)) {
    return fragment;
  }

  const parsed = parseJsonValue(fragment.json);
  if (typeof parsed !== 'string') {
    return fragment;
  }

  return {
    json: JSON.stringify(sanitizeSnsSubject(parsed)),
    paths: {},
  };
};

/**
 * Prefix resolved input path keys so subject and message keys do not collide.
 */
const prefixResolvedPathKeys = (
  template: string,
  paths: { [key: string]: string },
  prefix: string,
): InputFragment => {
  const keys = Object.keys(paths).sort((left, right) => right.length - left.length);
  if (keys.length === 0 || Token.isUnresolved(template)) {
    return { json: template, paths };
  }

  const prefixed: { [key: string]: string } = {};
  for (const key of keys) {
    prefixed[`${prefix}${key}`] = paths[key];
  }

  return {
    json: replacePlaceholderKeys(template, keys, prefix),
    paths: prefixed,
  };
};

/**
 * Rewrite `<key>` placeholders to the prefixed names.
 */
const replacePlaceholderKeys = (
  template: string,
  keys: readonly string[],
  prefix: string,
): string => {
  return keys.reduce((current, key) => {
    return current.split(`<${key}>`).join(`<${prefix}${key}>`);
  }, template);
};

/**
 * True when a path map or EventBridge placeholder needs an input template instead of a static input.
 */
const fragmentNeedsTemplate = (fragment: InputFragment): boolean => {
  if (Object.keys(fragment.paths).length > 0) {
    return true;
  }

  return fragment.json.includes('<');
};

/**
 * Combine path maps. The same key is allowed only when both sides name the same path.
 */
const mergePathMaps = (
  maps: readonly { field: string; paths: { [key: string]: string } }[],
): { [key: string]: string } => {
  const merged: { [key: string]: string } = {};
  const owners: { [key: string]: string } = {};

  for (const map of maps) {
    for (const key of Object.keys(map.paths)) {
      const path = map.paths[key];
      const existing = merged[key];
      if (existing !== undefined && existing !== path) {
        throw new Error(
          `${owners[key]} and ${map.field} must not reuse an input path key for different paths`,
        );
      }

      merged[key] = path;
      owners[key] = map.field;
    }
  }

  return merged;
};

/**
 * Resolve input JSON to a string when CloudFormation intrinsics are not required.
 */
const materializeInput = (stack: Stack, value: string | undefined): string | undefined => {
  if (value === undefined) {
    return undefined;
  }

  if (!Token.isUnresolved(value)) {
    return value;
  }

  const resolved = stack.resolve(value);
  if (typeof resolved !== 'string') {
    return value;
  }

  return resolved;
};

/** Parsed JSON, or undefined when the text is not JSON. */
const parseJsonValue = (json: string): unknown => {
  try {
    return JSON.parse(json);
  } catch {
    return undefined;
  }
};

/**
 * Stack that owns the publisher. Use the rule's stack when the rule is a construct.
 */
const resolutionStack = (rule: IRuleRef, topic: ITopic): Stack => {
  if (Construct.isConstruct(rule)) {
    return Stack.of(rule);
  }

  return Stack.of(topic);
};

const grantedTopicArns = new WeakMap<Node, Set<string>>();
const publisherDeclarations = new WeakMap<Stack, number>();
const failureDetectionStacks = new WeakSet<Stack>();
const saturationDetectionStacks = new WeakSet<Stack>();

/**
 * Declare the stack publisher. The generated class hardcodes a uuid, and CDK
 * keeps one function per stack for that uuid. Each declaration still needs its
 * own construct id; that wrapper does not create a resource.
 */
const publisherFunction = (
  rule: IRuleRef,
  topic: ITopic,
  targetId: string | undefined,
): IFunction => {
  const props = {
    description: 'Publish EventBridge events to SNS with a custom email subject',
    lambdaPurpose: PUBLISHER_LAMBDA_PURPOSE,
    timeout: PUBLISHER_TIMEOUT,
  };

  if (rule instanceof Construct && targetId !== undefined) {
    return new SnsPublishFunction(rule, `EmailNotifierPublisher${targetId}`, props);
  }

  const stack = resolutionStack(rule, topic);
  return new SnsPublishFunction(stack, publisherDeclarationId(stack), props);
};

/**
 * Numbered declaration id on the stack, for a rule reference or a bind without a target id.
 */
const publisherDeclarationId = (stack: Stack): string => {
  const count = publisherDeclarations.get(stack) ?? 0;
  publisherDeclarations.set(stack, count + 1);
  return `EventEmailNotifierPublisher${count}`;
};

/**
 * Create publisher failure alarms once per stack when detection is enabled.
 */
const addFailureDetection = (
  stack: Stack,
  handler: IFunction,
  detection: EventEmailNotifierFailureDetectionProps | undefined,
): void => {
  if (detection?.enabled !== true) {
    return;
  }

  if (failureDetectionStacks.has(stack)) {
    return;
  }

  failureDetectionStacks.add(stack);
  new LambdaFailureDetector(stack, 'EventEmailNotifierFailureDetection', {
    topic: detection.alarmTopic,
    lambdaFunction: handler,
  });
};

/**
 * Create publisher duration alarms once per stack when detection is enabled.
 */
const addSaturationDetection = (
  stack: Stack,
  handler: IFunction,
  detection: EventEmailNotifierSaturationDetectionProps | undefined,
): void => {
  if (detection?.enabled !== true) {
    return;
  }

  if (saturationDetectionStacks.has(stack)) {
    return;
  }

  saturationDetectionStacks.add(stack);
  new LambdaSaturationDetector(stack, 'EventEmailNotifierSaturationDetection', {
    alarmTopic: detection.alarmTopic,
    lambdaFunction: handler,
    durationNearTimeout: {
      timeout: PUBLISHER_TIMEOUT,
      p95Ratio: DURATION_P95_TIMEOUT_RATIO,
      p99Ratio: DURATION_P99_TIMEOUT_RATIO,
    },
  });
};

/**
 * Grant sns:Publish once per topic. The singleton role accumulates one statement per topic.
 */
const grantTopicPublish = (handler: IFunction, topic: ITopic): void => {
  const granted = grantedTopicArns.get(handler.permissionsNode) ?? new Set<string>();
  grantedTopicArns.set(handler.permissionsNode, granted);
  if (granted.has(topic.topicArn)) {
    return;
  }

  granted.add(topic.topicArn);
  topic.grantPublish(handler);
};

/**
 * Allow EventBridge to invoke the publisher Lambda for this rule.
 */
const addLambdaInvokePermission = (
  rule: IRuleRef,
  handler: IFunction,
): void => {
  let scope: Construct | undefined;
  let node = handler.permissionsNode;
  let permissionId = `AllowEventRule${Names.nodeUniqueId(rule.node)}`;

  if (rule instanceof Construct) {
    scope = rule;
    node = rule.node;
    permissionId = `AllowEventRule${Names.nodeUniqueId(handler.permissionsNode)}`;
  }

  if (node.tryFindChild(permissionId) !== undefined) {
    return;
  }

  handler.addPermission(permissionId, {
    scope,
    action: 'lambda:InvokeFunction',
    principal: new ServicePrincipal('events.amazonaws.com'),
    sourceArn: CfnRule.arnForRule(rule),
  });
};

/**
 * Allow EventBridge to send failed invocations to the DLQ when same-account.
 */
const addDeadLetterQueuePolicy = (rule: IRuleRef, queue: IQueue): void => {
  if (!sameEnvDimension(rule.env.region, queue.env.region)) {
    throw new Error('deadLetterQueue must be in the same region as the rule');
  }

  if (!sameEnvDimension(rule.env.account, queue.env.account)) {
    return;
  }

  const policyStatementId = `AllowEventRule${Names.nodeUniqueId(rule.node)}`;
  queue.addToResourcePolicy(new PolicyStatement({
    sid: policyStatementId,
    principals: [new ServicePrincipal('events.amazonaws.com')],
    effect: Effect.ALLOW,
    actions: ['sqs:SendMessage'],
    resources: [queue.queueArn],
    conditions: {
      ArnEquals: {
        'aws:SourceArn': CfnRule.arnForRule(rule),
      },
    },
  }));
};

/**
 * Map DLQ / retry props onto RuleTargetConfig fields.
 */
const bindRetryAndDlqConfig = (
  props: EventEmailNotifierProps,
): Pick<RuleTargetConfig, 'deadLetterConfig' | 'retryPolicy'> => {
  const { deadLetterQueue, retryAttempts, maxEventAge } = props;
  const hasRetryPolicy = (retryAttempts !== undefined && retryAttempts >= 0)
    || maxEventAge !== undefined;

  return {
    deadLetterConfig: deadLetterQueue === undefined
      ? undefined
      : { arn: deadLetterQueue.queueArn },
    retryPolicy: hasRetryPolicy
      ? {
        maximumRetryAttempts: retryAttempts,
        maximumEventAgeInSeconds: maxEventAge?.toSeconds({ integral: true }),
      }
      : undefined,
  };
};

/**
 * True when both values match, or either side is still a token.
 */
const sameEnvDimension = (dim1: string, dim2: string): boolean => {
  const comparison = Token.compareStrings(dim1, dim2);
  return comparison === TokenComparison.SAME
    || comparison === TokenComparison.ONE_UNRESOLVED
    || comparison === TokenComparison.BOTH_UNRESOLVED;
};
