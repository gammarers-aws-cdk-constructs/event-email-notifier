import {
  ensureSnsJsonMessageValue,
  parsePublishMessageStructure,
} from '../src/funcs/core/sns-json-message';
import { ensureSnsJsonMessage } from '../src/funcs/sns-publish.singleton-lambda';
import { SNS_MESSAGE_STRUCTURE_JSON } from '../src/settings/consts';

describe('parsePublishMessageStructure', () => {
  test('returns undefined when the field is omitted', () => {
    expect(parsePublishMessageStructure(undefined)).toBeUndefined();
  });

  test('reads json', () => {
    expect(parsePublishMessageStructure(SNS_MESSAGE_STRUCTURE_JSON)).toBe(SNS_MESSAGE_STRUCTURE_JSON);
  });

  test.each([
    ['a different string', 'raw'],
    ['a number', 1],
    ['a boolean', true],
    ['null', null],
    ['an object', { structure: 'json' }],
  ])('rejects %s', (_label, value) => {
    expect(() => parsePublishMessageStructure(value)).toThrow(/messageStructure is /);
  });
});

describe('ensureSnsJsonMessageValue', () => {
  test('accepts an object with a string default', () => {
    expect(() => ensureSnsJsonMessageValue(
      { default: 'Check the pipeline', email: 'Mail body' },
      '{"default":"Check the pipeline","email":"Mail body"}',
    )).not.toThrow();
  });

  test.each([
    ['JSON null', null],
    ['an array', ['default']],
    ['an object without default', { email: 'Mail body' }],
    ['a non-string default', { default: 1 }],
  ])('rejects %s', (_label, value) => {
    expect(() => ensureSnsJsonMessageValue(value, '{"email":"Mail body"}')).toThrow(/JSON object with default/);
  });
});

describe('ensureSnsJsonMessage', () => {
  test.each([
    ['{"default":"Check the pipeline"}'],
    ['{"default":"fallback","email":"Mail body"}'],
  ])('accepts %s', (message) => {
    expect(() => ensureSnsJsonMessage(message)).not.toThrow();
  });

  test.each([
    ['plain text', 'Check the pipeline'],
    ['JSON null', 'null'],
    ['an array', '["default"]'],
    ['an object without default', '{"email":"Mail body"}'],
    ['a non-string default', '{"default":1}'],
  ])('rejects %s', (_label, message) => {
    expect(() => ensureSnsJsonMessage(message)).toThrow(/JSON object with default/);
  });
});
