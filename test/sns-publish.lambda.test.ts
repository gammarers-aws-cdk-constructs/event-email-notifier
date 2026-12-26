import { PublishCommand, SNSClient } from '@aws-sdk/client-sns';
import { mockClient } from 'aws-sdk-client-mock';
import 'aws-sdk-client-mock-jest';
import { handler, toSnsMessage } from '../src/funcs/sns-publish.singleton-lambda';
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
  SNS_MESSAGE_ATTRIBUTE_DATA_TYPE_NUMBER,
  SNS_MESSAGE_ATTRIBUTE_DATA_TYPE_STRING,
  SNS_MESSAGE_STRUCTURE_JSON,
  SNS_SUBJECT_MAX_LENGTH,
} from '../src/settings/consts';

// The publisher constructs SNSClient at import time. mockClient stubs send on the class.
const snsMock = mockClient(SNSClient);
const topicArn = 'arn:aws:sns:us-east-1:123456789012:alerts';

const publishEvent = (subject: string, message: unknown): Record<string, unknown> => {
  return {
    [PUBLISH_TOPIC_ARN_FIELD]: topicArn,
    [PUBLISH_SUBJECT_FIELD]: subject,
    [PUBLISH_MESSAGE_FIELD]: message,
  };
};

describe('toSnsMessage', () => {
  test.each([
    ['Check the pipeline', 'Check the pipeline'],
    [{ source: 'aws.codepipeline' }, '{"source":"aws.codepipeline"}'],
    [null, 'null'],
    [undefined, 'null'],
  ])('serializes %j', (event, expected) => {
    expect(toSnsMessage(event)).toBe(expected);
  });

  test('omits prototype pollution keys from object payloads', () => {
    const event = JSON.parse('{"__proto__":{"admin":true},"source":"aws.codepipeline"}') as unknown;

    expect(toSnsMessage(event)).toBe('{"source":"aws.codepipeline"}');
  });
});

describe('handler', () => {
  beforeEach(() => {
    snsMock.reset();
    snsMock.on(PublishCommand).resolves({});
  });

  test.each([
    ['a string message', 'Check the pipeline', 'Check the pipeline'],
    ['an object message', { source: 'aws.codepipeline' }, '{"source":"aws.codepipeline"}'],
    ['a null message', null, 'null'],
  ])('publishes %s', async (_label, message, expected) => {
    await handler(publishEvent('Pipeline failed', message));

    expect(snsMock).toHaveReceivedCommandTimes(PublishCommand, 1);
    expect(snsMock).toHaveReceivedCommandWith(PublishCommand, {
      TopicArn: topicArn,
      Subject: 'Pipeline failed',
      Message: expected,
    });
  });

  test('publishes message attributes', async () => {
    await handler({
      ...publishEvent('Pipeline failed', 'body'),
      [PUBLISH_MESSAGE_ATTRIBUTES_FIELD]: [
        {
          [PUBLISH_MESSAGE_ATTRIBUTE_NAME_FIELD]: 'eventType',
          [PUBLISH_MESSAGE_ATTRIBUTE_DATA_TYPE_FIELD]: SNS_MESSAGE_ATTRIBUTE_DATA_TYPE_STRING,
          [PUBLISH_MESSAGE_ATTRIBUTE_VALUE_FIELD]: 'failed',
        },
        {
          [PUBLISH_MESSAGE_ATTRIBUTE_NAME_FIELD]: 'attempt',
          [PUBLISH_MESSAGE_ATTRIBUTE_DATA_TYPE_FIELD]: SNS_MESSAGE_ATTRIBUTE_DATA_TYPE_NUMBER,
          [PUBLISH_MESSAGE_ATTRIBUTE_VALUE_FIELD]: 2,
        },
      ],
    });

    expect(snsMock).toHaveReceivedCommandWith(PublishCommand, {
      TopicArn: topicArn,
      Subject: 'Pipeline failed',
      Message: 'body',
      MessageAttributes: {
        eventType: {
          DataType: 'String',
          StringValue: 'failed',
        },
        attempt: {
          DataType: 'Number',
          StringValue: '2',
        },
      },
    });
  });

  test('omits MessageAttributes when the payload has an empty array', async () => {
    await handler({
      ...publishEvent('Pipeline failed', 'body'),
      [PUBLISH_MESSAGE_ATTRIBUTES_FIELD]: [],
    });

    expect(snsMock).toHaveReceivedCommandWith(PublishCommand, {
      TopicArn: topicArn,
      Subject: 'Pipeline failed',
      Message: 'body',
    });
    expect(snsMock.commandCalls(PublishCommand)[0].args[0].input.MessageAttributes).toBeUndefined();
  });

  test('fails when message attributes are invalid', async () => {
    await expect(handler({
      ...publishEvent('Pipeline failed', 'body'),
      [PUBLISH_MESSAGE_ATTRIBUTES_FIELD]: { eventType: 'failed' },
    })).rejects.toThrow(/messageAttributes/);
    expect(snsMock).not.toHaveReceivedCommand(PublishCommand);
  });

  test('publishes a json message structure', async () => {
    const message = {
      default: 'Check the pipeline',
      email: 'Open the failed pipeline in the console',
    };

    await handler({
      ...publishEvent('Pipeline failed', message),
      [PUBLISH_MESSAGE_STRUCTURE_FIELD]: SNS_MESSAGE_STRUCTURE_JSON,
    });

    expect(snsMock).toHaveReceivedCommandWith(PublishCommand, {
      TopicArn: topicArn,
      Subject: 'Pipeline failed',
      Message: JSON.stringify(message),
      MessageStructure: SNS_MESSAGE_STRUCTURE_JSON,
    });
  });

  test('publishes json structure together with message attributes', async () => {
    await handler({
      ...publishEvent('Pipeline failed', '{"default":"Check the pipeline"}'),
      [PUBLISH_MESSAGE_STRUCTURE_FIELD]: SNS_MESSAGE_STRUCTURE_JSON,
      [PUBLISH_MESSAGE_ATTRIBUTES_FIELD]: [
        {
          [PUBLISH_MESSAGE_ATTRIBUTE_NAME_FIELD]: 'eventType',
          [PUBLISH_MESSAGE_ATTRIBUTE_DATA_TYPE_FIELD]: SNS_MESSAGE_ATTRIBUTE_DATA_TYPE_STRING,
          [PUBLISH_MESSAGE_ATTRIBUTE_VALUE_FIELD]: 'failed',
        },
      ],
    });

    expect(snsMock).toHaveReceivedCommandWith(PublishCommand, {
      TopicArn: topicArn,
      Subject: 'Pipeline failed',
      Message: '{"default":"Check the pipeline"}',
      MessageStructure: SNS_MESSAGE_STRUCTURE_JSON,
      MessageAttributes: {
        eventType: {
          DataType: 'String',
          StringValue: 'failed',
        },
      },
    });
  });

  test('fails when a json message structure body has no default key', async () => {
    await expect(handler({
      ...publishEvent('Pipeline failed', '{"email":"Mail body"}'),
      [PUBLISH_MESSAGE_STRUCTURE_FIELD]: SNS_MESSAGE_STRUCTURE_JSON,
    })).rejects.toThrow(/JSON object with default/);
    expect(snsMock).not.toHaveReceivedCommand(PublishCommand);
  });

  test('publishes FIFO ids', async () => {
    const fifoArn = `${topicArn}.fifo`;

    await handler({
      [PUBLISH_TOPIC_ARN_FIELD]: fifoArn,
      [PUBLISH_SUBJECT_FIELD]: 'Pipeline failed',
      [PUBLISH_MESSAGE_FIELD]: 'body',
      [PUBLISH_MESSAGE_GROUP_ID_FIELD]: 'pipeline-alerts',
      [PUBLISH_MESSAGE_DEDUPLICATION_ID_FIELD]: 'pipeline-1',
    });

    expect(snsMock).toHaveReceivedCommandWith(PublishCommand, {
      TopicArn: fifoArn,
      Subject: 'Pipeline failed',
      Message: 'body',
      MessageGroupId: 'pipeline-alerts',
      MessageDeduplicationId: 'pipeline-1',
    });
  });

  test('fails when a FIFO topic has no messageGroupId', async () => {
    await expect(handler({
      [PUBLISH_TOPIC_ARN_FIELD]: `${topicArn}.fifo`,
      [PUBLISH_SUBJECT_FIELD]: 'Pipeline failed',
      [PUBLISH_MESSAGE_FIELD]: 'body',
    })).rejects.toThrow(/expected messageGroupId/);
    expect(snsMock).not.toHaveReceivedCommand(PublishCommand);
  });

  test('fails when a standard topic has a FIFO id', async () => {
    await expect(handler({
      ...publishEvent('Pipeline failed', 'body'),
      [PUBLISH_MESSAGE_GROUP_ID_FIELD]: 'pipeline-alerts',
    })).rejects.toThrow(/expected no messageGroupId/);
    expect(snsMock).not.toHaveReceivedCommand(PublishCommand);
  });

  test('publishes a sanitized subject', async () => {
    const raw = `Alert\n${'x'.repeat(SNS_SUBJECT_MAX_LENGTH)}`;
    const subject = `Alert${'x'.repeat(SNS_SUBJECT_MAX_LENGTH - 'Alert'.length)}`;

    await handler(publishEvent(raw, 'body'));

    expect(snsMock).toHaveReceivedCommandWith(PublishCommand, {
      TopicArn: topicArn,
      Subject: subject,
      Message: 'body',
    });
  });

  test('fails when the payload is not an object', async () => {
    await expect(handler('Pipeline failed')).rejects.toThrow(/topicArn, subject, and message/);
    expect(snsMock).not.toHaveReceivedCommand(PublishCommand);
  });

  test('fails when the subject is empty after sanitization', async () => {
    await expect(handler(publishEvent('\n\t', 'Check the pipeline'))).rejects.toThrow(/non-control character/);
    expect(snsMock).not.toHaveReceivedCommand(PublishCommand);
  });

  test('fails when topicArn is missing', async () => {
    await expect(handler({
      [PUBLISH_SUBJECT_FIELD]: 'Pipeline failed',
      [PUBLISH_MESSAGE_FIELD]: 'Check the pipeline',
    })).rejects.toThrow(/topicArn/);
    expect(snsMock).not.toHaveReceivedCommand(PublishCommand);
  });
});
