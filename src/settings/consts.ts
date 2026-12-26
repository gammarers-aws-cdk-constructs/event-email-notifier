/**
 * JSON field carrying the SNS topic ARN in the publisher payload.
 */
export const PUBLISH_TOPIC_ARN_FIELD = 'topicArn';

/**
 * JSON field carrying the SNS subject in the publisher payload.
 */
export const PUBLISH_SUBJECT_FIELD = 'subject';

/**
 * JSON field carrying the SNS message body in the publisher payload.
 */
export const PUBLISH_MESSAGE_FIELD = 'message';

/**
 * JSON field carrying SNS message attributes in the publisher payload.
 */
export const PUBLISH_MESSAGE_ATTRIBUTES_FIELD = 'messageAttributes';

/**
 * JSON field carrying SNS MessageStructure in the publisher payload.
 */
export const PUBLISH_MESSAGE_STRUCTURE_FIELD = 'messageStructure';

/**
 * SNS Publish MessageStructure value that selects a protocol-specific JSON body.
 *
 * @see https://docs.aws.amazon.com/sns/latest/api/API_Publish.html
 */
export const SNS_MESSAGE_STRUCTURE_JSON = 'json';

/**
 * Required key in an SNS JSON message body.
 *
 * @see https://docs.aws.amazon.com/sns/latest/api/API_Publish.html
 */
export const SNS_MESSAGE_STRUCTURE_DEFAULT_KEY = 'default';

/**
 * JSON field carrying SNS MessageGroupId in the publisher payload.
 */
export const PUBLISH_MESSAGE_GROUP_ID_FIELD = 'messageGroupId';

/**
 * JSON field carrying SNS MessageDeduplicationId in the publisher payload.
 */
export const PUBLISH_MESSAGE_DEDUPLICATION_ID_FIELD = 'messageDeduplicationId';

/**
 * Suffix on FIFO SNS topic names and ARNs.
 *
 * @see https://docs.aws.amazon.com/sns/latest/dg/fifo-topic-code-examples.html
 */
export const SNS_FIFO_TOPIC_SUFFIX = '.fifo';

/**
 * Maximum length of MessageGroupId and MessageDeduplicationId.
 *
 * @see https://docs.aws.amazon.com/sns/latest/api/API_Publish.html
 */
export const SNS_FIFO_ID_MAX_LENGTH = 128;

/**
 * JSON field carrying one message attribute name in the publisher payload.
 */
export const PUBLISH_MESSAGE_ATTRIBUTE_NAME_FIELD = 'name';

/**
 * JSON field carrying one message attribute data type in the publisher payload.
 */
export const PUBLISH_MESSAGE_ATTRIBUTE_DATA_TYPE_FIELD = 'dataType';

/**
 * JSON field carrying one message attribute value in the publisher payload.
 */
export const PUBLISH_MESSAGE_ATTRIBUTE_VALUE_FIELD = 'value';

/**
 * SNS message attribute data type for text filter values.
 *
 * @see https://docs.aws.amazon.com/sns/latest/dg/sns-message-attributes.html
 */
export const SNS_MESSAGE_ATTRIBUTE_DATA_TYPE_STRING = 'String';

/**
 * SNS message attribute data type for numeric filter values.
 *
 * @see https://docs.aws.amazon.com/sns/latest/dg/sns-message-attributes.html
 */
export const SNS_MESSAGE_ATTRIBUTE_DATA_TYPE_NUMBER = 'Number';

/**
 * Maximum length of an SNS message attribute name.
 *
 * @see https://docs.aws.amazon.com/sns/latest/dg/sns-message-attributes.html
 */
export const SNS_MESSAGE_ATTRIBUTE_NAME_MAX_LENGTH = 256;

/**
 * Reserved SNS message attribute name prefix.
 *
 * @see https://docs.aws.amazon.com/sns/latest/dg/sns-message-attributes.html
 */
export const SNS_MESSAGE_ATTRIBUTE_RESERVED_PREFIX_AWS = 'aws.';

/**
 * Reserved SNS message attribute name prefix.
 *
 * @see https://docs.aws.amazon.com/sns/latest/dg/sns-message-attributes.html
 */
export const SNS_MESSAGE_ATTRIBUTE_RESERVED_PREFIX_AMAZON = 'amazon.';

/**
 * SNS Publish Subject must be shorter than 100 characters.
 *
 * @see https://docs.aws.amazon.com/sns/latest/api/API_Publish.html
 */
export const SNS_SUBJECT_MAX_LENGTH = 99;

/**
 * TCP connection budget for one SNS Publish attempt.
 */
export const SNS_CLIENT_CONNECTION_TIMEOUT_MS = 5_000;

/**
 * Response budget for one SNS Publish attempt.
 */
export const SNS_CLIENT_REQUEST_TIMEOUT_MS = 30_000;

/**
 * Publisher Lambda timeout, in seconds.
 *
 * Exceeds the connection and request budgets across SDK retries
 * so those retries finish inside the invocation.
 */
export const PUBLISHER_TIMEOUT_SECONDS = 120;
