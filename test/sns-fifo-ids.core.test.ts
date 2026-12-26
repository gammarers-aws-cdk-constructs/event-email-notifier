import {
  ensureFifoPublishIds,
  isFifoTopicArn,
  parseOptionalFifoId,
} from '../src/funcs/core/sns-fifo-ids';
import { SNS_FIFO_ID_MAX_LENGTH } from '../src/settings/consts';

const standardArn = 'arn:aws:sns:us-east-1:123456789012:alerts';
const fifoArn = 'arn:aws:sns:us-east-1:123456789012:alerts.fifo';

describe('isFifoTopicArn', () => {
  test.each([
    [fifoArn, true],
    [standardArn, false],
  ])('checks %s', (topicArn, expected) => {
    expect(isFifoTopicArn(topicArn)).toBe(expected);
  });
});

describe('parseOptionalFifoId', () => {
  test('returns undefined when the field is omitted', () => {
    expect(parseOptionalFifoId(undefined, 'messageGroupId')).toBeUndefined();
  });

  test('reads a non-empty id', () => {
    expect(parseOptionalFifoId('pipeline-alerts', 'messageGroupId')).toBe('pipeline-alerts');
  });

  test.each([
    ['an empty string', ''],
    ['a number', 1],
    ['a boolean', true],
    ['null', null],
    ['an object', { id: 'pipeline-alerts' }],
    ['an id that is too long', 'a'.repeat(SNS_FIFO_ID_MAX_LENGTH + 1)],
  ])('rejects %s', (_label, value) => {
    expect(() => parseOptionalFifoId(value, 'messageGroupId')).toThrow(/messageGroupId is /);
  });
});

describe('ensureFifoPublishIds', () => {
  test('accepts a FIFO topic with a group id', () => {
    expect(() => ensureFifoPublishIds(fifoArn, 'pipeline-alerts', undefined)).not.toThrow();
  });

  test('accepts a FIFO topic with a group id and a deduplication id', () => {
    expect(() => ensureFifoPublishIds(fifoArn, 'pipeline-alerts', 'pipeline-1')).not.toThrow();
  });

  test('accepts a standard topic without FIFO ids', () => {
    expect(() => ensureFifoPublishIds(standardArn, undefined, undefined)).not.toThrow();
  });

  test('rejects a FIFO topic without a group id', () => {
    expect(() => ensureFifoPublishIds(fifoArn, undefined, undefined)).toThrow(/expected messageGroupId/);
  });

  test('rejects a standard topic with a group id', () => {
    expect(() => ensureFifoPublishIds(standardArn, 'pipeline-alerts', undefined)).toThrow(/expected no messageGroupId/);
  });

  test('rejects a standard topic with a deduplication id', () => {
    expect(() => ensureFifoPublishIds(standardArn, undefined, 'pipeline-1')).toThrow(/expected no messageGroupId/);
  });
});
