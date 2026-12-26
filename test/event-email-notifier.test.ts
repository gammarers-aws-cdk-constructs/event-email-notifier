import { App, Duration, Lazy, Stack } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import {
  EventField,
  Rule,
  RuleTargetInput,
  type IRuleRef,
  type RuleTargetInputProperties,
} from 'aws-cdk-lib/aws-events';
import { Topic, type ITopic } from 'aws-cdk-lib/aws-sns';
import { Queue } from 'aws-cdk-lib/aws-sqs';
import { Construct } from 'constructs';
import { EventEmailNotifier } from '../src';
import {
  PUBLISHER_TIMEOUT_SECONDS,
  SNS_FIFO_ID_MAX_LENGTH,
  SNS_MESSAGE_ATTRIBUTE_NAME_MAX_LENGTH,
} from '../src/settings/consts';

const REMOVED_SUBJECT_ENV = 'SUBJECT';
const REMOVED_TOPIC_ARN_ENV = 'TOPIC_ARN';

const createStackWithRule = () => {
  const app = new App();
  const stack = new Stack(app, 'TestStack');
  const topic = new Topic(stack, 'Topic');
  const rule = new Rule(stack, 'Rule', {
    eventPattern: {
      source: ['aws.codepipeline'],
    },
  });
  return { stack, topic, rule };
};

class TargetInput extends RuleTargetInput {
  public constructor(private readonly properties: RuleTargetInputProperties) {
    super();
  }

  public bind(): RuleTargetInputProperties {
    return this.properties;
  }
}

class TopicPathInput extends RuleTargetInput {
  public constructor(
    private readonly topic: ITopic,
    private readonly path: string,
  ) {
    super();
  }

  public bind(rule: IRuleRef): RuleTargetInputProperties {
    const stack = Construct.isConstruct(rule) ? Stack.of(rule) : Stack.of(this.topic);

    return {
      inputTemplate: stack.toJsonString(this.topic.topicArn),
      inputPathsMap: { detail: this.path },
    };
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> => {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
};

const targetPayloadText = (template: Template): string => {
  const rules = template.findResources('AWS::Events::Rule');
  const chunks: string[] = [];

  for (const resource of Object.values(rules)) {
    const properties: unknown = resource.Properties;
    if (!isRecord(properties) || !Array.isArray(properties.Targets)) {
      continue;
    }

    for (const target of properties.Targets) {
      chunks.push(JSON.stringify(target));
    }
  }

  return chunks.join('\n');
};

const lambdaVariable = (
  resource: { [key: string]: unknown },
  name: string,
): unknown => {
  const properties: unknown = resource.Properties;
  if (!isRecord(properties) || !isRecord(properties.Environment)) {
    return undefined;
  }

  const variables: unknown = properties.Environment.Variables;
  if (!isRecord(variables)) {
    return undefined;
  }

  return variables[name];
};

const ruleTargets = (template: Template): Record<string, unknown>[] => {
  const targets: Record<string, unknown>[] = [];

  for (const resource of Object.values(template.findResources('AWS::Events::Rule'))) {
    const properties: unknown = resource.Properties;
    if (!isRecord(properties) || !Array.isArray(properties.Targets)) {
      continue;
    }

    for (const target of properties.Targets) {
      if (isRecord(target)) {
        targets.push(target);
      }
    }
  }

  return targets;
};

const publishStatementCount = (template: Template): number => {
  let count = 0;

  for (const resource of Object.values(template.findResources('AWS::IAM::Policy'))) {
    const properties: unknown = resource.Properties;
    if (!isRecord(properties) || !isRecord(properties.PolicyDocument)) {
      continue;
    }

    const statements: unknown = properties.PolicyDocument.Statement;
    if (!Array.isArray(statements)) {
      continue;
    }

    for (const statement of statements) {
      if (!isRecord(statement)) {
        continue;
      }

      const actions = Array.isArray(statement.Action) ? statement.Action : [statement.Action];
      if (actions.includes('sns:Publish')) {
        count += 1;
      }
    }
  }

  return count;
};

const targetFunctionId = (target: Record<string, unknown>): string => {
  const arn = target.Arn;
  if (!isRecord(arn) || !Array.isArray(arn['Fn::GetAtt'])) {
    throw new Error('target Arn must be a function GetAtt');
  }

  const logicalId = arn['Fn::GetAtt'][0];
  if (typeof logicalId !== 'string') {
    throw new Error('target Arn must name a function');
  }

  return logicalId;
};

/**
 * Shared publisher wiring: one rule, the expected Lambda count, and no subject env vars.
 */
const expectPublisherWiring = (template: Template, lambdaCount: number): void => {
  template.resourceCountIs('AWS::Events::Rule', 1);
  template.resourceCountIs('AWS::Lambda::Function', lambdaCount);
  template.hasResourceProperties('AWS::Lambda::Function', {
    Runtime: 'nodejs24.x',
    Handler: 'index.handler',
    Timeout: PUBLISHER_TIMEOUT_SECONDS,
    Code: {
      ZipFile: Match.absent(),
    },
  });

  for (const resource of Object.values(template.findResources('AWS::Lambda::Function'))) {
    expect(lambdaVariable(resource, REMOVED_SUBJECT_ENV)).toBeUndefined();
    expect(lambdaVariable(resource, REMOVED_TOPIC_ARN_ENV)).toBeUndefined();
  }

  template.hasResourceProperties('AWS::IAM::Policy', {
    PolicyDocument: {
      Statement: Match.arrayWith([
        Match.objectLike({
          Action: 'sns:Publish',
          Effect: 'Allow',
        }),
      ]),
    },
  });
};

describe('EventEmailNotifier', () => {
  test('routes EventBridge through Lambda to SNS with custom subject', () => {
    const { stack, topic, rule } = createStackWithRule();

    rule.addTarget(new EventEmailNotifier(topic, {
      subject: 'Pipeline failed',
      message: RuleTargetInput.fromText('Check the pipeline'),
    }));

    const template = Template.fromStack(stack);
    expectPublisherWiring(template, 1);

    const payload = targetPayloadText(template);
    expect(payload).toContain('Pipeline failed');
    expect(payload).toContain('Check the pipeline');
    expect(payload).toContain('EventEmailNotifier');
  });

  test('publishes the whole event when message is omitted', () => {
    const { stack, topic, rule } = createStackWithRule();

    rule.addTarget(new EventEmailNotifier(topic, {
      subject: 'Pipeline failed',
    }));

    const payload = targetPayloadText(Template.fromStack(stack));
    expect(payload).toContain('Pipeline failed');
    expect(payload).toContain('<aws.events.event.json>');
  });

  test.each<[string, string | RuleTargetInput]>([
    ['an event field', EventField.fromPath('$.detail.state')],
    ['an event path', RuleTargetInput.fromEventPath('$.detail.state')],
    ['text that contains an event field', RuleTargetInput.fromText(EventField.fromPath('$.detail.state'))],
  ])('reads the subject from %s', (_label, subject) => {
    const { stack, topic, rule } = createStackWithRule();

    rule.addTarget(new EventEmailNotifier(topic, {
      subject,
    }));

    const payload = targetPayloadText(Template.fromStack(stack));
    expect(payload).toContain('$.detail.state');
    expect(payload).toContain('<aws.events.event.json>');
  });

  test('passes a static object subject through as JSON', () => {
    const { stack, topic, rule } = createStackWithRule();

    rule.addTarget(new EventEmailNotifier(topic, {
      subject: RuleTargetInput.fromObject({
        text: 'hello',
      }),
    }));

    expect(targetPayloadText(Template.fromStack(stack))).toContain('hello');
  });

  test('keeps one object field as the subject value', () => {
    const { stack, topic, rule } = createStackWithRule();

    rule.addTarget(new EventEmailNotifier(topic, {
      subject: RuleTargetInput.fromObject({
        state: EventField.fromPath('$.detail.state'),
      }),
    }));

    const payload = targetPayloadText(Template.fromStack(stack));
    expect(payload).toContain('$.detail.state');
    expect(payload).toContain('<subject_detail-state>');
  });

  test('passes an object subject through the input transformer', () => {
    const { stack, topic, rule } = createStackWithRule();

    rule.addTarget(new EventEmailNotifier(topic, {
      subject: RuleTargetInput.fromObject({
        state: EventField.fromPath('$.detail.state'),
        pipeline: EventField.fromPath('$.detail.pipeline'),
      }),
    }));

    const payload = targetPayloadText(Template.fromStack(stack));
    expect(payload).toContain('$.detail.state');
    expect(payload).toContain('$.detail.pipeline');
    expect(payload).toContain('<subject_detail-state>');
    expect(payload).toContain('<subject_detail-pipeline>');
  });

  test('embeds a json message structure in the target input', () => {
    const { stack, topic, rule } = createStackWithRule();

    rule.addTarget(new EventEmailNotifier(topic, {
      subject: 'Pipeline failed',
      messageStructure: 'json',
      message: RuleTargetInput.fromObject({
        default: 'Check the pipeline',
        email: 'Open the failed pipeline in the console',
      }),
    }));

    const payload = targetPayloadText(Template.fromStack(stack));
    expect(payload).toContain('messageStructure');
    expect(payload).toContain('json');
    expect(payload).toContain('Check the pipeline');
    expect(payload).toContain('Open the failed pipeline in the console');
  });

  test('accepts a static json text body with default', () => {
    const { stack, topic, rule } = createStackWithRule();

    rule.addTarget(new EventEmailNotifier(topic, {
      subject: 'Pipeline failed',
      messageStructure: 'json',
      message: RuleTargetInput.fromText('{"default":"Check the pipeline"}'),
    }));

    expect(targetPayloadText(Template.fromStack(stack))).toContain('Check the pipeline');
  });

  test('leaves an event-derived json message for the Lambda to check', () => {
    const { stack, topic, rule } = createStackWithRule();

    rule.addTarget(new EventEmailNotifier(topic, {
      subject: 'Pipeline failed',
      messageStructure: 'json',
      message: RuleTargetInput.fromEventPath('$.detail.body'),
    }));

    expect(targetPayloadText(Template.fromStack(stack))).toContain('$.detail.body');
  });

  test('rejects json message structure without a message', () => {
    const { topic } = createStackWithRule();

    expect(() => {
      new EventEmailNotifier(topic, {
        subject: 'Pipeline failed',
        messageStructure: 'json',
      });
    }).toThrow(/message is required/);
  });

  test('rejects a message structure other than json', () => {
    const { topic } = createStackWithRule();

    expect(() => {
      new EventEmailNotifier(topic, {
        subject: 'Pipeline failed',
        message: RuleTargetInput.fromText('{"default":"Check the pipeline"}'),
        // EventEmailNotifierProps.messageStructure accepts only json.
        // raw is outside that type and is passed to lock the runtime rejection.
        messageStructure: 'raw' as 'json',
      });
    }).toThrow(/messageStructure must be json/);
  });

  test.each([
    ['plain text', 'Check the pipeline'],
    ['JSON without default', '{"email":"Mail body"}'],
    ['a JSON string', '"Check the pipeline"'],
  ])('rejects a static json message that is %s', (_label, message) => {
    const { topic, rule } = createStackWithRule();

    const target = new EventEmailNotifier(topic, {
      subject: 'Pipeline failed',
      messageStructure: 'json',
      message: RuleTargetInput.fromText(message),
    }).bind(rule);

    expect(() => target.input?.bind(rule)).toThrow(/JSON object with default/);
  });

  test('rejects a static json object message without default', () => {
    const { topic, rule } = createStackWithRule();

    const target = new EventEmailNotifier(topic, {
      subject: 'Pipeline failed',
      messageStructure: 'json',
      message: RuleTargetInput.fromObject({
        email: 'Mail body',
      }),
    }).bind(rule);

    expect(() => target.input?.bind(rule)).toThrow(/JSON object with default/);
  });

  test('embeds FIFO ids in the target input', () => {
    const { stack, rule } = createStackWithRule();
    const topic = new Topic(stack, 'FifoTopic', {
      fifo: true,
      contentBasedDeduplication: true,
    });

    rule.addTarget(new EventEmailNotifier(topic, {
      subject: 'Pipeline failed',
      messageGroupId: 'pipeline-alerts',
      messageDeduplicationId: 'pipeline-1',
    }));

    const payload = targetPayloadText(Template.fromStack(stack));
    expect(payload).toContain('pipeline-alerts');
    expect(payload).toContain('pipeline-1');
  });

  test('reads a FIFO id from the event', () => {
    const { stack, rule } = createStackWithRule();
    const topic = new Topic(stack, 'FifoTopic', { fifo: true });

    rule.addTarget(new EventEmailNotifier(topic, {
      subject: 'Pipeline failed',
      messageGroupId: EventField.fromPath('$.detail.pipeline'),
      messageDeduplicationId: RuleTargetInput.fromEventPath('$.id'),
    }));

    const payload = targetPayloadText(Template.fromStack(stack));
    expect(payload).toContain('$.detail.pipeline');
    expect(payload).toContain('$.id');
  });

  test('rejects a FIFO topic without messageGroupId', () => {
    const { stack } = createStackWithRule();
    const topic = new Topic(stack, 'FifoTopic', { fifo: true });

    expect(() => {
      new EventEmailNotifier(topic, {
        subject: 'Pipeline failed',
      });
    }).toThrow(/messageGroupId is required/);
  });

  test('rejects FIFO ids on a standard topic', () => {
    const { topic } = createStackWithRule();

    expect(() => {
      new EventEmailNotifier(topic, {
        subject: 'Pipeline failed',
        messageGroupId: 'pipeline-alerts',
      });
    }).toThrow(/only valid for a FIFO topic/);
  });

  test('allows FIFO ids when topic.fifo is unknown', () => {
    const { stack, topic, rule } = createStackWithRule();
    // ITopic.fifo is typed as boolean.
    // undefined is outside that type and is assigned to lock the synth path that leaves FIFO id checks to runtime.
    (topic as unknown as { fifo: boolean | undefined }).fifo = undefined;

    rule.addTarget(new EventEmailNotifier(topic, {
      subject: 'Pipeline failed',
      messageGroupId: 'pipeline-alerts',
    }));

    expect(targetPayloadText(Template.fromStack(stack))).toContain('pipeline-alerts');
  });

  test.each([
    ['an empty id', ''],
    ['an id that is too long', 'a'.repeat(SNS_FIFO_ID_MAX_LENGTH + 1)],
  ])('rejects %s', (_label, messageGroupId) => {
    const { stack } = createStackWithRule();
    const topic = new Topic(stack, 'FifoTopic', { fifo: true });

    expect(() => {
      new EventEmailNotifier(topic, {
        subject: 'Pipeline failed',
        messageGroupId,
      });
    }).toThrow(/non-empty string/);
  });

  test('rejects an unresolved FIFO id that is not an event path', () => {
    const { stack } = createStackWithRule();
    const topic = new Topic(stack, 'FifoTopic', { fifo: true });

    expect(() => {
      new EventEmailNotifier(topic, {
        subject: 'Pipeline failed',
        messageGroupId: Lazy.string({ produce: () => 'later' }),
      });
    }).toThrow(/event path/);
  });

  test('rejects a FIFO id that is not a string, an event path, or an event input', () => {
    const { stack, rule } = createStackWithRule();
    const topic = new Topic(stack, 'FifoTopic', { fifo: true });

    const target = new EventEmailNotifier(topic, {
      subject: 'Pipeline failed',
      // EventEmailNotifierProps.messageGroupId accepts only string | RuleTargetInput.
      // A boolean is outside that type and is passed to lock the runtime rejection.
      messageGroupId: true as unknown as string,
    }).bind(rule);

    expect(() => target.input?.bind(rule)).toThrow(/string, an event path, or an event input/);
  });

  test('embeds static message attributes in the target input', () => {
    const { stack, topic, rule } = createStackWithRule();

    rule.addTarget(new EventEmailNotifier(topic, {
      subject: 'Pipeline failed',
      message: RuleTargetInput.fromText('Check the pipeline'),
      messageAttributes: [
        { name: 'eventType', value: 'failed' },
        { name: 'attempt', value: 2, dataType: 'Number' },
      ],
    }));

    const payload = targetPayloadText(Template.fromStack(stack));
    expect(payload).toContain('eventType');
    expect(payload).toContain('failed');
    expect(payload).toContain('attempt');
    expect(payload).toContain('Number');
  });

  test('reads a message attribute value from the event', () => {
    const { stack, topic, rule } = createStackWithRule();

    rule.addTarget(new EventEmailNotifier(topic, {
      subject: 'Pipeline failed',
      messageAttributes: [
        { name: 'eventType', value: EventField.fromPath('$.detail-type') },
      ],
    }));

    const payload = targetPayloadText(Template.fromStack(stack));
    expect(payload).toContain('$.detail-type');
    expect(payload).toContain('eventType');
  });

  test('reads a message attribute value from RuleTargetInput', () => {
    const { stack, topic, rule } = createStackWithRule();

    rule.addTarget(new EventEmailNotifier(topic, {
      subject: 'Pipeline failed',
      messageAttributes: [
        {
          name: 'pipeline',
          value: RuleTargetInput.fromEventPath('$.detail.pipeline'),
        },
      ],
    }));

    expect(targetPayloadText(Template.fromStack(stack))).toContain('$.detail.pipeline');
  });

  test('omits message attributes when the list is empty', () => {
    const { stack, topic, rule } = createStackWithRule();

    rule.addTarget(new EventEmailNotifier(topic, {
      subject: 'Pipeline failed',
      messageAttributes: [],
    }));

    expect(targetPayloadText(Template.fromStack(stack))).not.toContain('messageAttributes');
  });

  test.each([
    ['an empty name', ''],
    ['a reserved name', 'AWS.reserved'],
    ['a name with a space', 'event type'],
    ['a name that is too long', 'a'.repeat(SNS_MESSAGE_ATTRIBUTE_NAME_MAX_LENGTH + 1)],
  ])('rejects %s', (_label, name) => {
    const { topic } = createStackWithRule();

    expect(() => {
      new EventEmailNotifier(topic, {
        subject: 'Pipeline failed',
        messageAttributes: [{ name, value: 'failed' }],
      });
    }).toThrow(/valid SNS attribute name/);
  });

  test('rejects a repeated message attribute name', () => {
    const { topic } = createStackWithRule();

    expect(() => {
      new EventEmailNotifier(topic, {
        subject: 'Pipeline failed',
        messageAttributes: [
          { name: 'eventType', value: 'failed' },
          { name: 'eventType', value: 'started' },
        ],
      });
    }).toThrow(/unique/);
  });

  test('accepts a Number attribute with a numeric string', () => {
    const { stack, topic, rule } = createStackWithRule();

    rule.addTarget(new EventEmailNotifier(topic, {
      subject: 'Pipeline failed',
      messageAttributes: [
        { name: 'attempt', value: '2', dataType: 'Number' },
      ],
    }));

    expect(targetPayloadText(Template.fromStack(stack))).toContain('attempt');
  });

  test.each([
    ['non-numeric text', 'two'],
    ['an empty string', ''],
    ['padded text', ' 2'],
  ])('rejects a Number attribute whose static value is %s', (_label, value) => {
    const { topic } = createStackWithRule();

    expect(() => {
      new EventEmailNotifier(topic, {
        subject: 'Pipeline failed',
        messageAttributes: [
          { name: 'attempt', value, dataType: 'Number' },
        ],
      });
    }).toThrow(/finite number/);
  });

  test('rejects a non-finite message attribute number', () => {
    const { topic } = createStackWithRule();

    expect(() => {
      new EventEmailNotifier(topic, {
        subject: 'Pipeline failed',
        messageAttributes: [
          { name: 'attempt', value: Number.NaN },
        ],
      });
    }).toThrow(/finite number/);
  });

  test('rejects an unresolved message attribute value that is not an event path', () => {
    const { topic } = createStackWithRule();

    expect(() => {
      new EventEmailNotifier(topic, {
        subject: 'Pipeline failed',
        messageAttributes: [
          { name: 'eventType', value: Lazy.string({ produce: () => 'later' }) },
        ],
      });
    }).toThrow(/event path/);
  });

  test('rejects a message attribute data type outside String and Number', () => {
    const { topic } = createStackWithRule();

    expect(() => {
      new EventEmailNotifier(topic, {
        subject: 'Pipeline failed',
        messageAttributes: [
          {
            name: 'payload',
            value: 'abc',
            // EventEmailNotifierMessageAttributeDataType accepts only String | Number.
            // Binary is outside that type and is passed to lock the runtime rejection.
            dataType: 'Binary' as 'String',
          },
        ],
      });
    }).toThrow(/String or Number/);
  });

  test('accepts a Number attribute whose event value is checked at runtime', () => {
    const { stack, topic, rule } = createStackWithRule();

    rule.addTarget(new EventEmailNotifier(topic, {
      subject: 'Pipeline failed',
      messageAttributes: [
        {
          name: 'attempt',
          value: EventField.fromPath('$.detail.attempt'),
          dataType: 'Number',
        },
      ],
    }));

    expect(targetPayloadText(Template.fromStack(stack))).toContain('$.detail.attempt');
  });

  test('embeds message fields from the event', () => {
    const { stack, topic, rule } = createStackWithRule();

    rule.addTarget(new EventEmailNotifier(topic, {
      subject: 'Pipeline failed',
      message: RuleTargetInput.fromObject({
        pipeline: EventField.fromPath('$.detail.pipeline'),
        state: EventField.fromPath('$.detail.state'),
      }),
    }));

    const payload = targetPayloadText(Template.fromStack(stack));
    expect(payload).toContain('Pipeline failed');
    expect(payload).toContain('$.detail.pipeline');
    expect(payload).toContain('$.detail.state');
    expect(payload).toContain('<message_detail-pipeline>');
    expect(payload).toContain('<message_detail-state>');
    expect(payload).not.toContain('<aws.events.event.json>');
  });

  test('sanitizes subject for SNS constraints', () => {
    const { stack, topic, rule } = createStackWithRule();

    rule.addTarget(new EventEmailNotifier(topic, {
      subject: `Alert\n${'x'.repeat(120)}`,
    }));

    const payload = targetPayloadText(Template.fromStack(stack));
    expect(payload).toContain(`Alert${'x'.repeat(94)}`);
    expect(payload).not.toContain(`Alert\n${'x'.repeat(120)}`);
  });

  test('sanitizes a static RuleTargetInput subject', () => {
    const { stack, topic, rule } = createStackWithRule();

    rule.addTarget(new EventEmailNotifier(topic, {
      subject: RuleTargetInput.fromText(`Alert\n${'x'.repeat(120)}`),
    }));

    const payload = targetPayloadText(Template.fromStack(stack));
    expect(payload).toContain(`Alert${'x'.repeat(94)}`);
  });

  test('rejects subject that becomes empty after sanitization', () => {
    const { topic } = createStackWithRule();

    expect(() => {
      new EventEmailNotifier(topic, {
        subject: '\n\r\t',
      });
    }).toThrow(/non-control character/);
  });

  test('rejects a static RuleTargetInput subject that sanitizes to empty', () => {
    const { topic, rule } = createStackWithRule();

    expect(() => {
      new EventEmailNotifier(topic, {
        subject: RuleTargetInput.fromText('\n'),
      }).bind(rule);
    }).toThrow(/non-control character/);
  });

  test('rejects an unresolved subject token that is not an event path', () => {
    const { topic } = createStackWithRule();

    expect(() => {
      new EventEmailNotifier(topic, {
        subject: Lazy.string({ produce: () => 'later' }),
      });
    }).toThrow(/event path/);
  });

  test('uses one Lambda for different subjects on the same rule', () => {
    const { stack, topic, rule } = createStackWithRule();

    rule.addTarget(new EventEmailNotifier(topic, {
      subject: 'First subject',
      message: RuleTargetInput.fromText('first'),
    }));
    rule.addTarget(new EventEmailNotifier(topic, {
      subject: 'Second subject',
      message: RuleTargetInput.fromText('second'),
    }));

    const template = Template.fromStack(stack);
    expectPublisherWiring(template, 1);
    expect(publishStatementCount(template)).toBe(1);
    expect(Object.keys(template.findResources('AWS::Lambda::Function'))[0])
      .toContain('EventEmailNotifier');

    const targets = ruleTargets(template);
    expect(targets).toHaveLength(2);
    expect(targetFunctionId(targets[0])).toBe(targetFunctionId(targets[1]));

    const first = JSON.stringify(targets[0]);
    const second = JSON.stringify(targets[1]);
    expect(first).toContain('First subject');
    expect(first).toContain('first');
    expect(first).not.toContain('Second subject');
    expect(second).toContain('Second subject');
    expect(second).toContain('second');
    expect(second).not.toContain('First subject');
  });

  test('reuses one Lambda when topic and subject match on the same rule', () => {
    const { stack, topic, rule } = createStackWithRule();

    rule.addTarget(new EventEmailNotifier(topic, {
      subject: 'Same subject',
      message: RuleTargetInput.fromText('one'),
    }));
    rule.addTarget(new EventEmailNotifier(topic, {
      subject: 'Same subject',
      message: RuleTargetInput.fromText('two'),
    }));

    const template = Template.fromStack(stack);
    expectPublisherWiring(template, 1);
    expect(publishStatementCount(template)).toBe(1);

    const targets = ruleTargets(template);
    expect(targets).toHaveLength(2);
    expect(targetFunctionId(targets[0])).toBe(targetFunctionId(targets[1]));
    expect(JSON.stringify(targets[0])).toContain('Same subject');
    expect(JSON.stringify(targets[0])).toContain('one');
    expect(JSON.stringify(targets[0])).not.toContain('two');
    expect(JSON.stringify(targets[1])).toContain('Same subject');
    expect(JSON.stringify(targets[1])).toContain('two');
    expect(JSON.stringify(targets[1])).not.toContain('"one"');
  });

  test('reuses one Lambda when the event path is the same', () => {
    const { stack, topic, rule } = createStackWithRule();

    rule.addTarget(new EventEmailNotifier(topic, {
      subject: EventField.fromPath('$.detail.state'),
      message: RuleTargetInput.fromText('one'),
    }));
    rule.addTarget(new EventEmailNotifier(topic, {
      subject: RuleTargetInput.fromEventPath('$.detail.state'),
      message: RuleTargetInput.fromText('two'),
    }));

    const template = Template.fromStack(stack);
    expectPublisherWiring(template, 1);

    const targets = ruleTargets(template);
    expect(targets).toHaveLength(2);
    expect(targetFunctionId(targets[0])).toBe(targetFunctionId(targets[1]));
    expect(JSON.stringify(targets[0])).toContain('$.detail.state');
    expect(JSON.stringify(targets[0])).toContain('one');
    expect(JSON.stringify(targets[1])).toContain('$.detail.state');
    expect(JSON.stringify(targets[1])).toContain('two');
  });

  test('uses one Lambda for the same subject on different topics', () => {
    const { stack, topic, rule } = createStackWithRule();
    const other = new Topic(stack, 'OtherTopic');

    rule.addTarget(new EventEmailNotifier(topic, {
      subject: 'Same subject',
      message: RuleTargetInput.fromText('one'),
    }));
    rule.addTarget(new EventEmailNotifier(other, {
      subject: 'Same subject',
      message: RuleTargetInput.fromText('two'),
    }));

    const template = Template.fromStack(stack);
    expectPublisherWiring(template, 1);
    expect(publishStatementCount(template)).toBe(2);

    const targets = ruleTargets(template);
    expect(targets).toHaveLength(2);
    expect(targetFunctionId(targets[0])).toBe(targetFunctionId(targets[1]));
    expect(JSON.stringify(targets[0])).toContain('one');
    expect(JSON.stringify(targets[1])).toContain('two');
  });

  test('uses one Lambda when bind is called without an id', () => {
    const { stack, topic, rule } = createStackWithRule();

    const alpha = new EventEmailNotifier(topic, { subject: 'Alpha' }).bind(rule);
    const beta = new EventEmailNotifier(topic, { subject: 'Beta' }).bind(rule);

    const template = Template.fromStack(stack);
    expect(Object.keys(template.findResources('AWS::Lambda::Function'))).toHaveLength(1);
    expect(JSON.stringify(alpha.input?.bind(rule))).toContain('Alpha');
    expect(JSON.stringify(beta.input?.bind(rule))).toContain('Beta');
  });

  test('uses one publisher for every rule in the stack', () => {
    const { stack, topic, rule } = createStackWithRule();
    const other = new Rule(stack, 'OtherRule', {
      eventPattern: { source: ['aws.codepipeline'] },
    });

    rule.addTarget(new EventEmailNotifier(topic, { subject: 'First subject' }));
    other.addTarget(new EventEmailNotifier(topic, { subject: 'Second subject' }));

    const template = Template.fromStack(stack);
    template.resourceCountIs('AWS::Lambda::Function', 1);
    template.resourceCountIs('AWS::Lambda::Permission', 2);
    template.resourceCountIs('AWS::Events::Rule', 2);
    expect(publishStatementCount(template)).toBe(1);

    const targets = ruleTargets(template);
    expect(targets).toHaveLength(2);
    expect(targetFunctionId(targets[0])).toBe(targetFunctionId(targets[1]));
  });

  test('declares the publisher under the rule with the target id', () => {
    const { stack, topic, rule } = createStackWithRule();

    rule.addTarget(new EventEmailNotifier(topic, { subject: 'First subject' }));
    rule.addTarget(new EventEmailNotifier(topic, { subject: 'Second subject' }));

    expect(rule.node.tryFindChild('EmailNotifierPublisherTarget0')).toBeDefined();
    expect(rule.node.tryFindChild('EmailNotifierPublisherTarget1')).toBeDefined();
    Template.fromStack(stack).resourceCountIs('AWS::Lambda::Function', 1);
  });

  test('creates a publisher in each stack', () => {
    const app = new App();
    const left = new Stack(app, 'Left');
    const right = new Stack(app, 'Right');
    const leftRule = new Rule(left, 'Rule', {
      eventPattern: { source: ['aws.codepipeline'] },
    });
    const rightRule = new Rule(right, 'Rule', {
      eventPattern: { source: ['aws.codepipeline'] },
    });

    leftRule.addTarget(new EventEmailNotifier(new Topic(left, 'Topic'), {
      subject: 'Left subject',
    }));
    rightRule.addTarget(new EventEmailNotifier(new Topic(right, 'Topic'), {
      subject: 'Right subject',
    }));

    Template.fromStack(left).resourceCountIs('AWS::Lambda::Function', 1);
    Template.fromStack(right).resourceCountIs('AWS::Lambda::Function', 1);
  });

  test('configures EventBridge target DLQ and retry policy', () => {
    const { stack, topic, rule } = createStackWithRule();
    const dlq = new Queue(stack, 'Dlq');

    rule.addTarget(new EventEmailNotifier(topic, {
      subject: 'With retries',
      deadLetterQueue: dlq,
      retryAttempts: 2,
      maxEventAge: Duration.hours(2),
    }));

    const template = Template.fromStack(stack);
    expectPublisherWiring(template, 1);
    template.hasResourceProperties('AWS::Events::Rule', {
      Targets: Match.arrayWith([
        Match.objectLike({
          DeadLetterConfig: {
            Arn: Match.anyValue(),
          },
          RetryPolicy: {
            MaximumRetryAttempts: 2,
            MaximumEventAgeInSeconds: 7200,
          },
        }),
      ]),
    });

    template.hasResourceProperties('AWS::SQS::QueuePolicy', {
      PolicyDocument: {
        Statement: Match.arrayWith([
          Match.objectLike({
            Action: 'sqs:SendMessage',
            Effect: 'Allow',
            Principal: {
              Service: 'events.amazonaws.com',
            },
          }),
        ]),
      },
    });
  });

  test('rejects an input that is not text, a path, or an object template', () => {
    const { topic, rule } = createStackWithRule();

    const target = new EventEmailNotifier(topic, {
      subject: new TargetInput({}),
    }).bind(rule);

    expect(() => target.input?.bind(rule)).toThrow(/text, an event path, or an object input/);
  });

  test('passes a constant input template through without path keys', () => {
    const { stack, topic, rule } = createStackWithRule();

    rule.addTarget(new EventEmailNotifier(topic, {
      subject: 'Static subject',
      message: new TargetInput({ inputTemplate: '{"note":"fixed"}' }),
    }));

    expect(targetPayloadText(Template.fromStack(stack))).toContain('fixed');
  });

  test('keeps a subject fragment that is not JSON', () => {
    const { stack, topic, rule } = createStackWithRule();

    rule.addTarget(new EventEmailNotifier(topic, {
      subject: new TargetInput({ input: 'not-json' }),
    }));

    expect(targetPayloadText(Template.fromStack(stack))).toContain('not-json');
  });

  test('rejects a message attribute value that is not text, a path, or an object template', () => {
    const { topic, rule } = createStackWithRule();

    const target = new EventEmailNotifier(topic, {
      subject: 'Pipeline failed',
      messageAttributes: [
        { name: 'eventType', value: new TargetInput({}) },
      ],
    }).bind(rule);

    expect(() => target.input?.bind(rule)).toThrow(/text, an event path, or an object input/);
  });

  test('rejects a message attribute value that is not a string, a number, or an event input', () => {
    const { topic, rule } = createStackWithRule();

    const target = new EventEmailNotifier(topic, {
      subject: 'Pipeline failed',
      messageAttributes: [
        {
          name: 'eventType',
          // EventEmailNotifierMessageAttribute.value accepts only string | number | RuleTargetInput.
          // A boolean is outside that type and is passed to lock the runtime rejection.
          value: true as unknown as string,
        },
      ],
    }).bind(rule);

    expect(() => target.input?.bind(rule)).toThrow(/string, a number, or an event input/);
  });

  test('rejects subject and a message attribute that reuse a path key for different paths', () => {
    const { topic, rule } = createStackWithRule();

    const target = new EventEmailNotifier(topic, {
      subject: new TopicPathInput(topic, '$.detail.state'),
      messageAttributes: [
        { name: 'pipeline', value: new TopicPathInput(topic, '$.detail.pipeline') },
      ],
    }).bind(rule);

    expect(() => target.input?.bind(rule)).toThrow(
      /must not reuse an input path key/,
    );
  });

  test('rejects subject and message that reuse a path key for different paths', () => {
    const { topic, rule } = createStackWithRule();

    const target = new EventEmailNotifier(topic, {
      subject: new TopicPathInput(topic, '$.detail.state'),
      message: new TopicPathInput(topic, '$.detail.pipeline'),
    }).bind(rule);

    expect(() => target.input?.bind(rule)).toThrow(
      /subject and message must not reuse an input path key/,
    );
  });

  test('allows subject and message to reuse a path key for the same path', () => {
    const { stack, topic, rule } = createStackWithRule();

    rule.addTarget(new EventEmailNotifier(topic, {
      subject: new TopicPathInput(topic, '$.detail.state'),
      message: new TopicPathInput(topic, '$.detail.state'),
    }));

    expect(targetPayloadText(Template.fromStack(stack))).toContain('$.detail.state');
  });

  test('rejects a dead-letter queue in another region', () => {
    const app = new App();
    const stack = new Stack(app, 'Home', {
      env: { account: '111111111111', region: 'us-east-1' },
    });
    const away = new Stack(app, 'Away', {
      env: { account: '111111111111', region: 'eu-west-1' },
    });
    const rule = new Rule(stack, 'Rule', {
      eventPattern: { source: ['aws.codepipeline'] },
    });

    expect(() => {
      rule.addTarget(new EventEmailNotifier(new Topic(stack, 'Topic'), {
        subject: 'Region mismatch',
        deadLetterQueue: new Queue(away, 'Dlq'),
      }));
    }).toThrow(/same region/);
  });

  test('does not grant the dead-letter queue when the account differs', () => {
    const app = new App();
    const stack = new Stack(app, 'Home', {
      env: { account: '111111111111', region: 'us-east-1' },
    });
    const away = new Stack(app, 'Away', {
      env: { account: '222222222222', region: 'us-east-1' },
    });
    const rule = new Rule(stack, 'Rule', {
      eventPattern: { source: ['aws.codepipeline'] },
    });

    rule.addTarget(new EventEmailNotifier(new Topic(stack, 'Topic'), {
      subject: 'Other account',
      deadLetterQueue: new Queue(away, 'Dlq', { queueName: 'cross-account-dlq' }),
    }));

    Template.fromStack(stack).hasResourceProperties('AWS::Events::Rule', {
      Targets: Match.arrayWith([
        Match.objectLike({
          DeadLetterConfig: { Arn: Match.anyValue() },
        }),
      ]),
    });
    Template.fromStack(away).resourceCountIs('AWS::SQS::QueuePolicy', 0);
  });

  test('places the publisher in the topic stack when the rule is not a construct', () => {
    const { stack, topic, rule } = createStackWithRule();
    const ruleRef = {
      node: rule.node,
      env: rule.env,
      ruleRef: {
        ruleArn: 'arn:aws:events:us-east-1:123456789012:rule/example',
      },
    } as IRuleRef;

    new EventEmailNotifier(topic, { subject: 'Plain subject' }).bind(ruleRef);

    expect(Object.keys(Template.fromStack(stack).findResources('AWS::Lambda::Function'))).toHaveLength(1);
  });
});

interface SnapshotCase {
  readonly name: string;
  readonly lambdaCount: number;
  readonly arrange: (scope: ReturnType<typeof createStackWithRule>) => void;
  readonly assert: (template: Template) => void;
}

const snapshotCases: readonly SnapshotCase[] = [
  {
    name: 'static subject',
    lambdaCount: 1,
    arrange: ({ topic, rule }) => {
      rule.addTarget(new EventEmailNotifier(topic, {
        subject: 'Pipeline failed',
        message: RuleTargetInput.fromText('Check the pipeline'),
      }));
    },
    assert: (template) => {
      const payload = targetPayloadText(template);
      expect(payload).toContain('Pipeline failed');
      expect(payload).toContain('Check the pipeline');
    },
  },
  {
    name: 'event path subject',
    lambdaCount: 1,
    arrange: ({ topic, rule }) => {
      rule.addTarget(new EventEmailNotifier(topic, {
        subject: EventField.fromPath('$.detail.state'),
      }));
    },
    assert: (template) => {
      const payload = targetPayloadText(template);
      expect(payload).toContain('$.detail.state');
      expect(payload).toContain('<aws.events.event.json>');
    },
  },
  {
    name: 'dead-letter queue and retry',
    lambdaCount: 1,
    arrange: ({ stack, topic, rule }) => {
      rule.addTarget(new EventEmailNotifier(topic, {
        subject: 'With retries',
        deadLetterQueue: new Queue(stack, 'Dlq'),
        retryAttempts: 2,
        maxEventAge: Duration.hours(2),
      }));
    },
    assert: (template) => {
      template.hasResourceProperties('AWS::Events::Rule', {
        Targets: Match.arrayWith([
          Match.objectLike({
            DeadLetterConfig: {
              Arn: Match.anyValue(),
            },
            RetryPolicy: {
              MaximumRetryAttempts: 2,
              MaximumEventAgeInSeconds: 7200,
            },
          }),
        ]),
      });
    },
  },
  {
    name: 'distinct subjects',
    lambdaCount: 1,
    arrange: ({ topic, rule }) => {
      rule.addTarget(new EventEmailNotifier(topic, {
        subject: 'First subject',
        message: RuleTargetInput.fromText('first'),
      }));
      rule.addTarget(new EventEmailNotifier(topic, {
        subject: 'Second subject',
        message: RuleTargetInput.fromText('second'),
      }));
    },
    assert: (template) => {
      const targets = ruleTargets(template);
      expect(targets).toHaveLength(2);
      expect(targetFunctionId(targets[0])).toBe(targetFunctionId(targets[1]));
      expect(JSON.stringify(targets[0])).toContain('First subject');
      expect(JSON.stringify(targets[0])).not.toContain('Second subject');
      expect(JSON.stringify(targets[1])).toContain('Second subject');
      expect(JSON.stringify(targets[1])).not.toContain('First subject');
    },
  },
  {
    name: 'message attributes',
    lambdaCount: 1,
    arrange: ({ topic, rule }) => {
      rule.addTarget(new EventEmailNotifier(topic, {
        subject: 'Pipeline failed',
        message: RuleTargetInput.fromText('Check the pipeline'),
        messageAttributes: [
          { name: 'eventType', value: 'failed' },
        ],
      }));
    },
    assert: (template) => {
      const payload = targetPayloadText(template);
      expect(payload).toContain('eventType');
      expect(payload).toContain('failed');
    },
  },
  {
    name: 'json message structure',
    lambdaCount: 1,
    arrange: ({ topic, rule }) => {
      rule.addTarget(new EventEmailNotifier(topic, {
        subject: 'Pipeline failed',
        messageStructure: 'json',
        message: RuleTargetInput.fromObject({
          default: 'Check the pipeline',
          email: 'Open the failed pipeline in the console',
        }),
      }));
    },
    assert: (template) => {
      const payload = targetPayloadText(template);
      expect(payload).toContain('messageStructure');
      expect(payload).toContain('Check the pipeline');
    },
  },
  {
    name: 'fifo topic',
    lambdaCount: 1,
    arrange: ({ stack, rule }) => {
      const topic = new Topic(stack, 'FifoTopic', {
        fifo: true,
        contentBasedDeduplication: true,
      });
      rule.addTarget(new EventEmailNotifier(topic, {
        subject: 'Pipeline failed',
        messageGroupId: 'pipeline-alerts',
      }));
    },
    assert: (template) => {
      expect(targetPayloadText(template)).toContain('pipeline-alerts');
    },
  },
  {
    name: 'reused subject',
    lambdaCount: 1,
    arrange: ({ topic, rule }) => {
      rule.addTarget(new EventEmailNotifier(topic, {
        subject: 'Same subject',
        message: RuleTargetInput.fromText('one'),
      }));
      rule.addTarget(new EventEmailNotifier(topic, {
        subject: 'Same subject',
        message: RuleTargetInput.fromText('two'),
      }));
    },
    assert: (template) => {
      const targets = ruleTargets(template);
      expect(targets).toHaveLength(2);
      expect(targetFunctionId(targets[0])).toBe(targetFunctionId(targets[1]));
      expect(JSON.stringify(targets[0])).toContain('one');
      expect(JSON.stringify(targets[1])).toContain('two');
    },
  },
];

describe('representative synthesized templates', () => {
  test.each(snapshotCases)('$name', ({ name, lambdaCount, arrange, assert }) => {
    const scope = createStackWithRule();
    arrange(scope);
    const template = Template.fromStack(scope.stack);
    expectPublisherWiring(template, lambdaCount);
    assert(template);
    expect(template.toJSON()).toMatchSnapshot(name);
  });
});

const PUBLISHER_TIMEOUT_MS = PUBLISHER_TIMEOUT_SECONDS * 1000;
const DURATION_P95_THRESHOLD_MS = Math.round(PUBLISHER_TIMEOUT_MS * 0.8);
const DURATION_P99_THRESHOLD_MS = Math.round(PUBLISHER_TIMEOUT_MS * 0.9);

describe('failure detection', () => {
  test('creates no alarms when detection is omitted', () => {
    const { stack, topic, rule } = createStackWithRule();

    rule.addTarget(new EventEmailNotifier(topic, {
      subject: 'Pipeline failed',
    }));

    Template.fromStack(stack).resourceCountIs('AWS::CloudWatch::Alarm', 0);
  });

  test('creates no alarms when detection is disabled', () => {
    const { stack, topic, rule } = createStackWithRule();

    rule.addTarget(new EventEmailNotifier(topic, {
      subject: 'Pipeline failed',
      failureDetection: { enabled: false },
    }));

    Template.fromStack(stack).resourceCountIs('AWS::CloudWatch::Alarm', 0);
  });

  test('creates Errors and Throttles alarms without an action', () => {
    const { stack, topic, rule } = createStackWithRule();

    rule.addTarget(new EventEmailNotifier(topic, {
      subject: 'Pipeline failed',
      failureDetection: { enabled: true },
    }));

    const template = Template.fromStack(stack);
    template.resourceCountIs('AWS::CloudWatch::Alarm', 2);
    template.resourceCountIs('AWS::SNS::Topic', 1);
    template.hasResourceProperties('AWS::CloudWatch::Alarm', {
      Namespace: 'AWS/Lambda',
      MetricName: 'Errors',
      AlarmActions: Match.absent(),
    });
    template.hasResourceProperties('AWS::CloudWatch::Alarm', {
      Namespace: 'AWS/Lambda',
      MetricName: 'Throttles',
      AlarmActions: Match.absent(),
    });
  });

  test('notifies the given topic from failure alarms', () => {
    const { stack, topic, rule } = createStackWithRule();
    const alarmTopic = new Topic(stack, 'AlarmTopic');

    rule.addTarget(new EventEmailNotifier(topic, {
      subject: 'Pipeline failed',
      failureDetection: {
        enabled: true,
        alarmTopic,
      },
    }));

    const template = Template.fromStack(stack);
    template.resourceCountIs('AWS::CloudWatch::Alarm', 2);
    template.resourceCountIs('AWS::SNS::Topic', 2);
    template.hasResourceProperties('AWS::CloudWatch::Alarm', {
      MetricName: 'Errors',
      AlarmActions: [stack.resolve(alarmTopic.topicArn)],
    });
    template.hasResourceProperties('AWS::CloudWatch::Alarm', {
      MetricName: 'Throttles',
      AlarmActions: [stack.resolve(alarmTopic.topicArn)],
    });
  });

  test('creates failure alarms once when two notifiers enable detection', () => {
    const { stack, topic, rule } = createStackWithRule();

    rule.addTarget(new EventEmailNotifier(topic, {
      subject: 'First subject',
      failureDetection: { enabled: true },
    }));
    rule.addTarget(new EventEmailNotifier(topic, {
      subject: 'Second subject',
      failureDetection: { enabled: true },
    }));

    Template.fromStack(stack).resourceCountIs('AWS::CloudWatch::Alarm', 2);
  });
});

describe('saturation detection', () => {
  test('creates no alarms when detection is omitted', () => {
    const { stack, topic, rule } = createStackWithRule();

    rule.addTarget(new EventEmailNotifier(topic, {
      subject: 'Pipeline failed',
    }));

    Template.fromStack(stack).resourceCountIs('AWS::CloudWatch::Alarm', 0);
  });

  test('creates no alarms when detection is disabled', () => {
    const { stack, topic, rule } = createStackWithRule();

    rule.addTarget(new EventEmailNotifier(topic, {
      subject: 'Pipeline failed',
      saturationDetection: { enabled: false },
    }));

    Template.fromStack(stack).resourceCountIs('AWS::CloudWatch::Alarm', 0);
  });

  test('creates p95 and p99 Duration alarms without an action', () => {
    const { stack, topic, rule } = createStackWithRule();

    rule.addTarget(new EventEmailNotifier(topic, {
      subject: 'Pipeline failed',
      saturationDetection: { enabled: true },
    }));

    const template = Template.fromStack(stack);
    template.resourceCountIs('AWS::CloudWatch::Alarm', 2);
    template.resourceCountIs('AWS::SNS::Topic', 1);
    template.hasResourceProperties('AWS::CloudWatch::Alarm', {
      Namespace: 'AWS/Lambda',
      MetricName: 'Duration',
      ExtendedStatistic: 'p95',
      Threshold: DURATION_P95_THRESHOLD_MS,
      AlarmActions: Match.absent(),
    });
    template.hasResourceProperties('AWS::CloudWatch::Alarm', {
      Namespace: 'AWS/Lambda',
      MetricName: 'Duration',
      ExtendedStatistic: 'p99',
      Threshold: DURATION_P99_THRESHOLD_MS,
      AlarmActions: Match.absent(),
    });
  });

  test('notifies the given topic from saturation alarms', () => {
    const { stack, topic, rule } = createStackWithRule();
    const alarmTopic = new Topic(stack, 'AlarmTopic');

    rule.addTarget(new EventEmailNotifier(topic, {
      subject: 'Pipeline failed',
      saturationDetection: {
        enabled: true,
        alarmTopic,
      },
    }));

    const template = Template.fromStack(stack);
    template.resourceCountIs('AWS::CloudWatch::Alarm', 2);
    template.resourceCountIs('AWS::SNS::Topic', 2);
    template.hasResourceProperties('AWS::CloudWatch::Alarm', {
      MetricName: 'Duration',
      ExtendedStatistic: 'p95',
      AlarmActions: [stack.resolve(alarmTopic.topicArn)],
    });
    template.hasResourceProperties('AWS::CloudWatch::Alarm', {
      MetricName: 'Duration',
      ExtendedStatistic: 'p99',
      AlarmActions: [stack.resolve(alarmTopic.topicArn)],
    });
  });

  test('creates saturation alarms once when two notifiers enable detection', () => {
    const { stack, topic, rule } = createStackWithRule();

    rule.addTarget(new EventEmailNotifier(topic, {
      subject: 'First subject',
      saturationDetection: { enabled: true },
    }));
    rule.addTarget(new EventEmailNotifier(topic, {
      subject: 'Second subject',
      saturationDetection: { enabled: true },
    }));

    Template.fromStack(stack).resourceCountIs('AWS::CloudWatch::Alarm', 2);
  });
});
