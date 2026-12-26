import {
  SNS_MESSAGE_STRUCTURE_DEFAULT_KEY,
  SNS_MESSAGE_STRUCTURE_JSON,
} from '../../settings/consts';

const isRecord = (value: unknown): value is Record<string, unknown> => {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
};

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
 * Read optional MessageStructure from the publisher payload.
 *
 * @param value - `messageStructure` field, or undefined when omitted
 * @returns `json` when the field is set, otherwise undefined
 * @throws Error when the field is present and is not `json`
 */
export const parsePublishMessageStructure = (
  value: unknown,
): typeof SNS_MESSAGE_STRUCTURE_JSON | undefined => {
  if (value === undefined) {
    return undefined;
  }

  if (value !== SNS_MESSAGE_STRUCTURE_JSON) {
    throw new Error(
      `messageStructure is ${shownValue(value)}, expected ${SNS_MESSAGE_STRUCTURE_JSON}`,
    );
  }

  return SNS_MESSAGE_STRUCTURE_JSON;
};

/**
 * Reject a parsed body that SNS cannot publish with MessageStructure json.
 *
 * @param parsed - Value produced by parsing the SNS message body
 * @param message - Serialized SNS message body, used in the error text
 * @throws Error when the value is not an object with a string `default`
 */
export const ensureSnsJsonMessageValue = (parsed: unknown, message: string): void => {
  if (!isRecord(parsed) || typeof parsed[SNS_MESSAGE_STRUCTURE_DEFAULT_KEY] !== 'string') {
    throw new Error(
      `message is ${JSON.stringify(message)}, expected a JSON object with ${SNS_MESSAGE_STRUCTURE_DEFAULT_KEY}`,
    );
  }
};
