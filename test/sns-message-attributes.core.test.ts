import {
  isSnsMessageAttributeName,
  isSnsMessageAttributeNumber,
  parsePublishMessageAttributes,
  toSnsMessageAttributes,
} from '../src/funcs/core/sns-message-attributes';
import {
  PUBLISH_MESSAGE_ATTRIBUTE_DATA_TYPE_FIELD,
  PUBLISH_MESSAGE_ATTRIBUTE_NAME_FIELD,
  PUBLISH_MESSAGE_ATTRIBUTE_VALUE_FIELD,
  SNS_MESSAGE_ATTRIBUTE_DATA_TYPE_NUMBER,
  SNS_MESSAGE_ATTRIBUTE_DATA_TYPE_STRING,
  SNS_MESSAGE_ATTRIBUTE_NAME_MAX_LENGTH,
} from '../src/settings/consts';

const attribute = (
  name: string,
  value: unknown,
  dataType: unknown = SNS_MESSAGE_ATTRIBUTE_DATA_TYPE_STRING,
): Record<string, unknown> => {
  return {
    [PUBLISH_MESSAGE_ATTRIBUTE_NAME_FIELD]: name,
    [PUBLISH_MESSAGE_ATTRIBUTE_DATA_TYPE_FIELD]: dataType,
    [PUBLISH_MESSAGE_ATTRIBUTE_VALUE_FIELD]: value,
  };
};

describe('isSnsMessageAttributeName', () => {
  test.each([
    ['eventType', true],
    ['event.type', true],
    ['event_type-1', true],
    ['', false],
    ['.leading', false],
    ['trailing.', false],
    ['double..dot', false],
    ['has space', false],
    ['AWS.reserved', false],
    ['amazon.reserved', false],
    ['a'.repeat(SNS_MESSAGE_ATTRIBUTE_NAME_MAX_LENGTH), true],
    ['a'.repeat(SNS_MESSAGE_ATTRIBUTE_NAME_MAX_LENGTH + 1), false],
  ])('checks %j', (name, expected) => {
    expect(isSnsMessageAttributeName(name)).toBe(expected);
  });
});

describe('isSnsMessageAttributeNumber', () => {
  test.each([
    [1, true],
    [1.5, true],
    ['2', true],
    ['2.5', true],
    [Number.NaN, false],
    [Number.POSITIVE_INFINITY, false],
    ['', false],
    [' 2', false],
    ['two', false],
  ])('checks %j', (value, expected) => {
    expect(isSnsMessageAttributeNumber(value)).toBe(expected);
  });
});

describe('parsePublishMessageAttributes', () => {
  test('returns undefined when the field is omitted', () => {
    expect(parsePublishMessageAttributes(undefined)).toBeUndefined();
  });

  test('reads string and number attributes', () => {
    expect(parsePublishMessageAttributes([
      attribute('eventType', 'failed'),
      attribute('attempt', 2, SNS_MESSAGE_ATTRIBUTE_DATA_TYPE_NUMBER),
    ])).toEqual([
      {
        name: 'eventType',
        dataType: SNS_MESSAGE_ATTRIBUTE_DATA_TYPE_STRING,
        value: 'failed',
      },
      {
        name: 'attempt',
        dataType: SNS_MESSAGE_ATTRIBUTE_DATA_TYPE_NUMBER,
        value: 2,
      },
    ]);
  });

  test('keeps an empty array', () => {
    expect(parsePublishMessageAttributes([])).toEqual([]);
  });

  test.each([
    ['an object', { eventType: 'failed' }],
    ['a string', 'eventType'],
    ['null', null],
  ])('rejects %s', (_label, value) => {
    expect(() => parsePublishMessageAttributes(value)).toThrow(/messageAttributes is /);
  });

  test('rejects an item that is not an object', () => {
    expect(() => parsePublishMessageAttributes(['eventType'])).toThrow(/item is /);
  });

  test('rejects an invalid name', () => {
    expect(() => parsePublishMessageAttributes([
      attribute('AWS.reserved', 'failed'),
    ])).toThrow(/name is /);
  });

  test('rejects a missing name', () => {
    expect(() => parsePublishMessageAttributes([
      {
        [PUBLISH_MESSAGE_ATTRIBUTE_DATA_TYPE_FIELD]: SNS_MESSAGE_ATTRIBUTE_DATA_TYPE_STRING,
        [PUBLISH_MESSAGE_ATTRIBUTE_VALUE_FIELD]: 'failed',
      },
    ])).toThrow(/name is undefined/);
  });

  test('rejects a repeated name', () => {
    expect(() => parsePublishMessageAttributes([
      attribute('eventType', 'failed'),
      attribute('eventType', 'started'),
    ])).toThrow(/unique name/);
  });

  test('rejects a data type other than String or Number', () => {
    expect(() => parsePublishMessageAttributes([
      attribute('payload', 'abc', 'Binary'),
    ])).toThrow(/dataType is /);
  });

  test('rejects a value that is not a string or a number', () => {
    expect(() => parsePublishMessageAttributes([
      attribute('eventType', { state: 'FAILED' }),
    ])).toThrow(/value is /);
  });

  test('rejects a Number value that is not finite', () => {
    expect(() => parsePublishMessageAttributes([
      attribute('attempt', 'two', SNS_MESSAGE_ATTRIBUTE_DATA_TYPE_NUMBER),
    ])).toThrow(/finite number/);
  });

  test('rejects a non-finite number value', () => {
    expect(() => parsePublishMessageAttributes([
      attribute('attempt', Number.NaN),
    ])).toThrow(/finite number/);
  });
});

describe('toSnsMessageAttributes', () => {
  test('returns undefined when attributes are omitted', () => {
    expect(toSnsMessageAttributes(undefined)).toBeUndefined();
  });

  test('returns undefined when attributes are empty', () => {
    expect(toSnsMessageAttributes([])).toBeUndefined();
  });

  test('maps attributes to SNS MessageAttributes', () => {
    expect(toSnsMessageAttributes([
      {
        name: 'eventType',
        dataType: SNS_MESSAGE_ATTRIBUTE_DATA_TYPE_STRING,
        value: 'failed',
      },
      {
        name: 'attempt',
        dataType: SNS_MESSAGE_ATTRIBUTE_DATA_TYPE_NUMBER,
        value: 2,
      },
    ])).toEqual({
      eventType: {
        DataType: 'String',
        StringValue: 'failed',
      },
      attempt: {
        DataType: 'Number',
        StringValue: '2',
      },
    });
  });
});
