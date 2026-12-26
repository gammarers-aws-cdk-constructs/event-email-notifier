import { PublishCommand, SNSClient } from '@aws-sdk/client-sns';
import { NodeHttpHandler } from '@smithy/node-http-handler';
import { quietStringify } from 'quiet-json-parser';
import {
  SNS_CLIENT_CONNECTION_TIMEOUT_MS,
  SNS_CLIENT_REQUEST_TIMEOUT_MS,
} from '../settings/consts';
import { parsePublishRequest } from './core/parse-publish-request';
import { sanitizeSnsSubject } from './core/sanitize-sns-subject';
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
 * Publish the EventBridge payload to SNS.
 *
 * The event is `{ topicArn, subject, message }` from the input transformer.
 * Optional `messageAttributes` are sent as SNS MessageAttributes.
 * The subject is sanitized to SNS limits before Publish.
 *
 * @param event - Payload EventBridge passed to the function
 * @throws Error when the event is not an object with `topicArn`, `subject`, and `message`
 * @throws Error when `topicArn` is missing, empty, or not a string
 * @throws Error when `subject` is not a string, or is empty after sanitization
 * @throws Error when `message` is missing
 * @throws Error when `messageAttributes` is present and is not an array of valid attributes
 */
export const handler = async (event: unknown): Promise<void> => {
  const request = parsePublishRequest(event);
  const subject = sanitizeSnsSubject(request.subject);

  if (subject.length === 0) {
    throw new Error(
      `subject is ${JSON.stringify(request.subject)}, expected at least one non-control character after sanitization`,
    );
  }

  const messageAttributes = toSnsMessageAttributes(request.messageAttributes);
  if (messageAttributes === undefined) {
    await sns.send(new PublishCommand({
      TopicArn: request.topicArn,
      Subject: subject,
      Message: toSnsMessage(request.message),
    }));
    return;
  }

  await sns.send(new PublishCommand({
    TopicArn: request.topicArn,
    Subject: subject,
    Message: toSnsMessage(request.message),
    MessageAttributes: messageAttributes,
  }));
};
