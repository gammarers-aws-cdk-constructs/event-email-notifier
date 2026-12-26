import {
  PUBLISH_MESSAGE_ATTRIBUTE_DATA_TYPE_FIELD,
  PUBLISH_MESSAGE_ATTRIBUTE_NAME_FIELD,
  PUBLISH_MESSAGE_ATTRIBUTE_VALUE_FIELD,
  SNS_MESSAGE_ATTRIBUTE_DATA_TYPE_NUMBER,
  SNS_MESSAGE_ATTRIBUTE_DATA_TYPE_STRING,
  SNS_MESSAGE_ATTRIBUTE_NAME_MAX_LENGTH,
  SNS_MESSAGE_ATTRIBUTE_RESERVED_PREFIX_AMAZON,
  SNS_MESSAGE_ATTRIBUTE_RESERVED_PREFIX_AWS,
} from '../../settings/consts';

/** Characters allowed in an SNS message attribute name. */
const MESSAGE_ATTRIBUTE_NAME_PATTERN = /^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*$/;

/**
 * One message attribute after the publisher payload is parsed.
 */
export interface PublishMessageAttribute {
  /** Attribute name used by SNS subscription filters. */
  readonly name: string;
  /** SNS data type. */
  readonly dataType: typeof SNS_MESSAGE_ATTRIBUTE_DATA_TYPE_STRING | typeof SNS_MESSAGE_ATTRIBUTE_DATA_TYPE_NUMBER;
  /** Attribute value before it is written as SNS StringValue. */
  readonly value: string | number;
}

/**
 * SNS Publish MessageAttributes map.
 */
export interface SnsMessageAttributeValue {
  readonly DataType: string;
  readonly StringValue: string;
}

const isRecord = (value: unknown): value is Record<string, unknown> => {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
};

/**
 * Render a rejected payload value so the error names what arrived.
 */
const shownValue = (value: unknown): string => {
  if (value === undefined) {
    return 'undefined';
  }

  if (typeof value === 'string') {
    return JSON.stringify(value);
  }

  if (value === null || typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }

  return JSON.stringify(value);
};

/**
 * True when the name follows SNS message attribute rules.
 */
export const isSnsMessageAttributeName = (name: string): boolean => {
  if (name.length === 0 || name.length > SNS_MESSAGE_ATTRIBUTE_NAME_MAX_LENGTH) {
    return false;
  }

  if (!MESSAGE_ATTRIBUTE_NAME_PATTERN.test(name)) {
    return false;
  }

  const lowered = name.toLowerCase();
  return !lowered.startsWith(SNS_MESSAGE_ATTRIBUTE_RESERVED_PREFIX_AWS)
    && !lowered.startsWith(SNS_MESSAGE_ATTRIBUTE_RESERVED_PREFIX_AMAZON);
};

/**
 * True when a Number attribute can be sent as SNS StringValue.
 */
export const isSnsMessageAttributeNumber = (value: string | number): boolean => {
  if (typeof value === 'number') {
    return Number.isFinite(value);
  }

  if (value.length === 0 || value.trim() !== value) {
    return false;
  }

  return Number.isFinite(Number(value));
};

/**
 * Read optional message attributes from the publisher payload.
 *
 * @param value - `messageAttributes` field, or undefined when omitted
 * @returns Parsed attributes, or undefined when the field is absent
 * @throws Error when the field is present and is not an array of valid attributes
 */
export const parsePublishMessageAttributes = (
  value: unknown,
): readonly PublishMessageAttribute[] | undefined => {
  if (value === undefined) {
    return undefined;
  }

  if (!Array.isArray(value)) {
    throw new Error(`messageAttributes is ${shownValue(value)}, expected an array`);
  }

  const attributes: PublishMessageAttribute[] = [];
  const seen = new Set<string>();

  for (const item of value) {
    attributes.push(parsePublishMessageAttribute(item, seen));
  }

  return attributes;
};

/**
 * Read one publisher message attribute and reject a repeated name.
 */
const parsePublishMessageAttribute = (
  item: unknown,
  seen: Set<string>,
): PublishMessageAttribute => {
  if (!isRecord(item)) {
    throw new Error(`messageAttributes item is ${shownValue(item)}, expected an object`);
  }

  const name = item[PUBLISH_MESSAGE_ATTRIBUTE_NAME_FIELD];
  const dataType = item[PUBLISH_MESSAGE_ATTRIBUTE_DATA_TYPE_FIELD];
  const value = item[PUBLISH_MESSAGE_ATTRIBUTE_VALUE_FIELD];

  if (typeof name !== 'string' || !isSnsMessageAttributeName(name)) {
    throw new Error(`messageAttributes name is ${shownValue(name)}, expected a valid SNS attribute name`);
  }

  if (seen.has(name)) {
    throw new Error(`messageAttributes name is ${JSON.stringify(name)}, expected a unique name`);
  }

  seen.add(name);

  if (
    dataType !== SNS_MESSAGE_ATTRIBUTE_DATA_TYPE_STRING
    && dataType !== SNS_MESSAGE_ATTRIBUTE_DATA_TYPE_NUMBER
  ) {
    throw new Error(
      `messageAttributes dataType is ${shownValue(dataType)}, expected String or Number`,
    );
  }

  if (typeof value !== 'string' && typeof value !== 'number') {
    throw new Error(
      `messageAttributes value is ${shownValue(value)}, expected a string or a number`,
    );
  }

  if (dataType === SNS_MESSAGE_ATTRIBUTE_DATA_TYPE_NUMBER && !isSnsMessageAttributeNumber(value)) {
    throw new Error(
      `messageAttributes value is ${shownValue(value)}, expected a finite number`,
    );
  }

  if (typeof value === 'number' && !Number.isFinite(value)) {
    throw new Error(
      `messageAttributes value is ${shownValue(value)}, expected a finite number`,
    );
  }

  return {
    name,
    dataType,
    value,
  };
};

/**
 * Convert parsed attributes into the SNS Publish MessageAttributes map.
 *
 * @param attributes - Parsed publisher attributes
 * @returns SNS map, or undefined when there is nothing to send
 */
export const toSnsMessageAttributes = (
  attributes: readonly PublishMessageAttribute[] | undefined,
): { [name: string]: SnsMessageAttributeValue } | undefined => {
  if (attributes === undefined || attributes.length === 0) {
    return undefined;
  }

  const mapped: { [name: string]: SnsMessageAttributeValue } = {};
  for (const attribute of attributes) {
    mapped[attribute.name] = {
      DataType: attribute.dataType,
      StringValue: String(attribute.value),
    };
  }

  return mapped;
};
