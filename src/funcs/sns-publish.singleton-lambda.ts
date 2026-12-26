import { PublishCommand, SNSClient, type PublishCommandInput } from '@aws-sdk/client-sns';
import { NodeHttpHandler } from '@smithy/node-http-handler';
import { quietParse, quietStringify } from 'quiet-json-parser';
import {
  SNS_CLIENT_CONNECTION_TIMEOUT_MS,
  SNS_CLIENT_REQUEST_TIMEOUT_MS,
  SNS_MESSAGE_STRUCTURE_DEFAULT_KEY,
  SNS_MESSAGE_STRUCTURE_JSON,
} from '../settings/consts';
import { parsePublishRequest } from './core/parse-publish-request';
import { sanitizeSnsSubject } from './core/sanitize-sns-subject';
import { ensureFifoPublishIds } from './core/sns-fifo-ids';
import { ensureSnsJsonMessageValue } from './core/sns-json-message';
import { toSnsMessageAttributes } from './core/sns-message-attributes';

// Region comes from the Lambda environment. HTTP timeouts stay inside the function timeout across retries.
const sns = new SNSClient({
  requestHandler: new NodeHttpHandler({
    connectionTimeout: SNS_CLIENT_CONNECTION_TIMEOUT_MS,
    requestTimeout: SNS_CLIENT_REQUEST_TIMEOUT_MS,
  }),
});

/** SNS body used when the payload cannot be serialized. */
const SNS_MESSAGE_FALLBACK = 'null';

/** Marks a failed JSON parse so a successful `null` stays distinct. */
const JSON_MESSAGE_PARSE_FAILED = Symbol('json message parse failed');

/**
 * Serialize the publisher `message` field into an SNS message body.
 *
 * String inputs are published as-is. Other values are JSON, with prototype-pollution keys omitted.
 * When the value cannot be serialized, the body is JSON null.
 *
 * @param event - `message` value from the publisher payload
 * @returns Message body for SNS Publish
 */
export const toSnsMessage = (event: unknown): string => {
  if (typeof event === 'string') {
    return event;
  }

  return quietStringify(event, SNS_MESSAGE_FALLBACK);
};

/**
 * Reject a body that SNS cannot publish with MessageStructure json.
 *
 * @param message - Serialized SNS message body
 * @throws Error when the body is not JSON, is not an object, or has no string `default`
 */
export const ensureSnsJsonMessage = (message: string): void => {
  const parsed: unknown = quietParse(message, { fallback: JSON_MESSAGE_PARSE_FAILED });
  if (parsed === JSON_MESSAGE_PARSE_FAILED) {
    throw new Error(
      `message is ${JSON.stringify(message)}, expected a JSON object with ${SNS_MESSAGE_STRUCTURE_DEFAULT_KEY}`,
    );
  }

  ensureSnsJsonMessageValue(parsed, message);
};

/**
 * Publish the EventBridge payload to SNS.
 *
 * The event is `{ topicArn, subject, message }` from the input transformer.
 * Optional `messageAttributes` are sent as SNS MessageAttributes.
 * Optional `messageStructure` `json` is sent as SNS MessageStructure.
 * Optional FIFO ids are sent as MessageGroupId and MessageDeduplicationId.
 * The subject is sanitized to SNS limits before Publish.
 *
 * @param event - Payload EventBridge passed to the function
 * @throws Error when the event is not an object with `topicArn`, `subject`, and `message`
 * @throws Error when `topicArn` is missing, empty, or not a string
 * @throws Error when `subject` is not a string, or is empty after sanitization
 * @throws Error when `message` is missing
 * @throws Error when `messageAttributes` is present and is not an array of valid attributes
 * @throws Error when `messageStructure` is `json` and the body is not a JSON object with `default`
 * @throws Error when a FIFO topic has no `messageGroupId`, or a standard topic has a FIFO id
 */
export const handler = async (event: unknown): Promise<void> => {
  const request = parsePublishRequest(event);
  const subject = sanitizeSnsSubject(request.subject);

  if (subject.length === 0) {
    throw new Error(
      `subject is ${JSON.stringify(request.subject)}, expected at least one non-control character after sanitization`,
    );
  }

  ensureFifoPublishIds(request.topicArn, request.messageGroupId, request.messageDeduplicationId);

  const message = toSnsMessage(request.message);
  const input: PublishCommandInput = {
    TopicArn: request.topicArn,
    Subject: subject,
    Message: message,
  };

  if (request.messageGroupId !== undefined) {
    input.MessageGroupId = request.messageGroupId;
  }

  if (request.messageDeduplicationId !== undefined) {
    input.MessageDeduplicationId = request.messageDeduplicationId;
  }

  const messageAttributes = toSnsMessageAttributes(request.messageAttributes);
  if (messageAttributes !== undefined) {
    input.MessageAttributes = messageAttributes;
  }

  if (request.messageStructure === SNS_MESSAGE_STRUCTURE_JSON) {
    ensureSnsJsonMessage(message);
    input.MessageStructure = SNS_MESSAGE_STRUCTURE_JSON;
  }

  await sns.send(new PublishCommand(input));
};
