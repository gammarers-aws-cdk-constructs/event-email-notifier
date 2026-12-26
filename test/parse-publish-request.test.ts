import { parsePublishRequest } from '../src/funcs/core/parse-publish-request';
import {
  PUBLISH_MESSAGE_ATTRIBUTES_FIELD,
  PUBLISH_MESSAGE_ATTRIBUTE_DATA_TYPE_FIELD,
  PUBLISH_MESSAGE_ATTRIBUTE_NAME_FIELD,
  PUBLISH_MESSAGE_ATTRIBUTE_VALUE_FIELD,
  PUBLISH_MESSAGE_DEDUPLICATION_ID_FIELD,
  PUBLISH_MESSAGE_FIELD,
  PUBLISH_MESSAGE_GROUP_ID_FIELD,
  PUBLISH_MESSAGE_STRUCTURE_FIELD,
  PUBLISH_SUBJECT_FIELD,
  PUBLISH_TOPIC_ARN_FIELD,
  SNS_MESSAGE_ATTRIBUTE_DATA_TYPE_STRING,
  SNS_MESSAGE_STRUCTURE_JSON,
} from '../src/settings/consts';

const topicArn = 'arn:aws:sns:us-east-1:123456789012:alerts';

describe('parsePublishRequest', () => {
  test('reads topic, subject, and message', () => {
    expect(parsePublishRequest({
      [PUBLISH_TOPIC_ARN_FIELD]: topicArn,
      [PUBLISH_SUBJECT_FIELD]: 'Pipeline failed',
      [PUBLISH_MESSAGE_FIELD]: { state: 'FAILED' },
    })).toEqual({
      topicArn,
      subject: 'Pipeline failed',
      message: { state: 'FAILED' },
    });
  });

  test('reads message attributes', () => {
    expect(parsePublishRequest({
      [PUBLISH_TOPIC_ARN_FIELD]: topicArn,
      [PUBLISH_SUBJECT_FIELD]: 'Pipeline failed',
      [PUBLISH_MESSAGE_FIELD]: 'body',
      [PUBLISH_MESSAGE_ATTRIBUTES_FIELD]: [
        {
          [PUBLISH_MESSAGE_ATTRIBUTE_NAME_FIELD]: 'eventType',
          [PUBLISH_MESSAGE_ATTRIBUTE_DATA_TYPE_FIELD]: SNS_MESSAGE_ATTRIBUTE_DATA_TYPE_STRING,
          [PUBLISH_MESSAGE_ATTRIBUTE_VALUE_FIELD]: 'failed',
        },
      ],
    })).toEqual({
      topicArn,
      subject: 'Pipeline failed',
      message: 'body',
      messageAttributes: [
        {
          name: 'eventType',
          dataType: SNS_MESSAGE_ATTRIBUTE_DATA_TYPE_STRING,
          value: 'failed',
        },
      ],
    });
  });

  test('reads FIFO ids', () => {
    expect(parsePublishRequest({
      [PUBLISH_TOPIC_ARN_FIELD]: `${topicArn}.fifo`,
      [PUBLISH_SUBJECT_FIELD]: 'Pipeline failed',
      [PUBLISH_MESSAGE_FIELD]: 'body',
      [PUBLISH_MESSAGE_GROUP_ID_FIELD]: 'pipeline-alerts',
      [PUBLISH_MESSAGE_DEDUPLICATION_ID_FIELD]: 'pipeline-1',
    })).toEqual({
      topicArn: `${topicArn}.fifo`,
      subject: 'Pipeline failed',
      message: 'body',
      messageGroupId: 'pipeline-alerts',
      messageDeduplicationId: 'pipeline-1',
    });
  });

  test('reads message structure json', () => {
    expect(parsePublishRequest({
      [PUBLISH_TOPIC_ARN_FIELD]: topicArn,
      [PUBLISH_SUBJECT_FIELD]: 'Pipeline failed',
      [PUBLISH_MESSAGE_FIELD]: '{"default":"body"}',
      [PUBLISH_MESSAGE_STRUCTURE_FIELD]: SNS_MESSAGE_STRUCTURE_JSON,
    })).toEqual({
      topicArn,
      subject: 'Pipeline failed',
      message: '{"default":"body"}',
      messageStructure: SNS_MESSAGE_STRUCTURE_JSON,
    });
  });

  test('keeps a null message', () => {
    expect(parsePublishRequest({
      [PUBLISH_TOPIC_ARN_FIELD]: topicArn,
      [PUBLISH_SUBJECT_FIELD]: 'Pipeline failed',
      [PUBLISH_MESSAGE_FIELD]: null,
    })).toEqual({
      topicArn,
      subject: 'Pipeline failed',
      message: null,
    });
  });

  test.each([
    ['a string', 'Pipeline failed'],
    ['an array', ['Pipeline failed']],
    ['null', null],
  ])('rejects %s', (_label, event) => {
    expect(() => parsePublishRequest(event)).toThrow(/topicArn, subject, and message/);
  });

  test('rejects a missing message', () => {
    expect(() => parsePublishRequest({
      [PUBLISH_TOPIC_ARN_FIELD]: topicArn,
      [PUBLISH_SUBJECT_FIELD]: 'Pipeline failed',
    })).toThrow(/message/);
  });

  test.each([
    ['missing', {}],
    ['empty', { [PUBLISH_TOPIC_ARN_FIELD]: '' }],
    ['not a string', { [PUBLISH_TOPIC_ARN_FIELD]: 12 }],
  ])('rejects a topicArn that is %s', (_label, event) => {
    expect(() => parsePublishRequest({
      ...event,
      [PUBLISH_SUBJECT_FIELD]: 'Pipeline failed',
      [PUBLISH_MESSAGE_FIELD]: 'body',
    })).toThrow(/topicArn/);
  });

  test('rejects a FIFO id that is empty', () => {
    expect(() => parsePublishRequest({
      [PUBLISH_TOPIC_ARN_FIELD]: `${topicArn}.fifo`,
      [PUBLISH_SUBJECT_FIELD]: 'Pipeline failed',
      [PUBLISH_MESSAGE_FIELD]: 'body',
      [PUBLISH_MESSAGE_GROUP_ID_FIELD]: '',
    })).toThrow(/messageGroupId/);
  });

  test('rejects a message structure that is not json', () => {
    expect(() => parsePublishRequest({
      [PUBLISH_TOPIC_ARN_FIELD]: topicArn,
      [PUBLISH_SUBJECT_FIELD]: 'Pipeline failed',
      [PUBLISH_MESSAGE_FIELD]: '{"default":"body"}',
      [PUBLISH_MESSAGE_STRUCTURE_FIELD]: 'raw',
    })).toThrow(/messageStructure/);
  });

  test('rejects a subject that is not a string', () => {
    expect(() => parsePublishRequest({
      [PUBLISH_TOPIC_ARN_FIELD]: topicArn,
      [PUBLISH_SUBJECT_FIELD]: { state: 'FAILED' },
      [PUBLISH_MESSAGE_FIELD]: 'body',
    })).toThrow(/subject is \{"state":"FAILED"\}, expected a string/);
  });
});
