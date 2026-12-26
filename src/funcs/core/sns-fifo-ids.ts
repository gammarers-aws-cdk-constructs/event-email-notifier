import {
  SNS_FIFO_ID_MAX_LENGTH,
  SNS_FIFO_TOPIC_SUFFIX,
} from '../../settings/consts';

/**
 * Render a rejected payload value so the error names what arrived.
 */
const shownValue = (value: unknown): string => {
  if (typeof value === 'string') {
    return JSON.stringify(value);
  }

  if (value === null || typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }

  return JSON.stringify(value);
};

/**
 * True when the topic ARN names a FIFO topic.
 */
export const isFifoTopicArn = (topicArn: string): boolean => {
  return topicArn.endsWith(SNS_FIFO_TOPIC_SUFFIX);
};

/**
 * Read an optional FIFO publish id from the publisher payload.
 *
 * @param value - Field value, or undefined when omitted
 * @param fieldName - Payload field name used in the error text
 * @returns The id, or undefined when the field is absent
 * @throws Error when the field is present and is not a non-empty string within the SNS limit
 */
export const parseOptionalFifoId = (
  value: unknown,
  fieldName: string,
): string | undefined => {
  if (value === undefined) {
    return undefined;
  }

  if (typeof value !== 'string' || value.length === 0 || value.length > SNS_FIFO_ID_MAX_LENGTH) {
    throw new Error(
      `${fieldName} is ${shownValue(value)}, expected a non-empty string of at most ${SNS_FIFO_ID_MAX_LENGTH} characters`,
    );
  }

  return value;
};

/**
 * Reject FIFO publish ids that do not match the topic ARN.
 *
 * @param topicArn - SNS topic ARN from the publisher payload
 * @param messageGroupId - Parsed MessageGroupId
 * @param messageDeduplicationId - Parsed MessageDeduplicationId
 * @throws Error when a FIFO topic has no MessageGroupId, or a standard topic has a FIFO id
 */
export const ensureFifoPublishIds = (
  topicArn: string,
  messageGroupId: string | undefined,
  messageDeduplicationId: string | undefined,
): void => {
  if (isFifoTopicArn(topicArn) && messageGroupId === undefined) {
    throw new Error(
      `topicArn is ${JSON.stringify(topicArn)}, expected messageGroupId for a FIFO topic`,
    );
  }

  if (!isFifoTopicArn(topicArn) && (messageGroupId !== undefined || messageDeduplicationId !== undefined)) {
    throw new Error(
      `topicArn is ${JSON.stringify(topicArn)}, expected no messageGroupId or messageDeduplicationId`,
    );
  }
};
