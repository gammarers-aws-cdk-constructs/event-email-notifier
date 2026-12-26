# Event Email Notifier (CDK v2)

[![npm version](https://img.shields.io/npm/v/event-email-notifier?style=flat-square)](https://www.npmjs.com/package/event-email-notifier)
[![license](https://img.shields.io/npm/l/event-email-notifier?style=flat-square)](https://www.npmjs.com/package/event-email-notifier)
[![Node.js](https://img.shields.io/node/v/event-email-notifier?style=flat-square)](https://www.npmjs.com/package/event-email-notifier)
[![build](https://img.shields.io/github/actions/workflow/status/gammarers-aws-cdk-constructs/event-email-notifier/build.yml?label=build&style=flat-square)](https://github.com/gammarers-aws-cdk-constructs/event-email-notifier/actions/workflows/build.yml)

[![View on Construct Hub](https://constructs.dev/badge?package=event-email-notifier)](https://constructs.dev/packages/event-email-notifier)

EventBridge rule target that sends email through Amazon SNS with a custom subject.
The subject can be a fixed string or a value taken from the event, such as a pipeline state.

## Features

- Plug into an existing EventBridge rule via `rule.addTarget(...)`
- Custom SNS email subject (EventBridge cannot set subject when SNS is a direct target)
- Subject from a string, an event path (`$.detail.state`), or `RuleTargetInput`
- Subject sanitization for SNS Publish limits (control characters removed, max 99 chars)
- SNS message attributes for subscription filter policies
- Protocol-specific SNS bodies with `messageStructure: 'json'`
- FIFO topic `messageGroupId` and `messageDeduplicationId`
- EventBridge target dead-letter queue and retry settings
- Optional CloudWatch alarms for publisher failures (`failureDetection`, off by default)
- Optional CloudWatch alarms when publisher duration nears the timeout (`saturationDetection`, off by default)

## How it works

EventBridge invokes a small Lambda publisher with an input object of `topicArn`, `subject`, and `message`. When `messageAttributes` is set, that array is included as well. When `messageStructure` is `json`, that field is included too. The Lambda removes control characters from the subject, truncates it to 99 characters, and calls SNS `Publish` with that subject and message. Message attributes are sent as SNS `MessageAttributes` so subscription filters can match them. A `json` message structure is sent as SNS `MessageStructure`, and the body must be a JSON object with a string `default` key. FIFO topics receive `MessageGroupId`, and `MessageDeduplicationId` when that prop is set. A string or other static text subject is checked when the stack is synthesized. A subject taken from the event is checked on each invocation, and an empty result fails that invocation. The subject that reaches the Lambda must be a string. An object subject fails that invocation. String messages are published as-is. Other message values are JSON.

Each stack has one publisher Lambda. The generated function sets a fixed uuid, and CDK shares that function across every notifier in the stack. The target input carries that target's topic, subject, and message, so different subjects and topics still share the function. Email subscriptions are not created by this library, and the topic resource policy is not modified—add subscriptions in the console or API when addresses change.

SNS retries use the AWS SDK client configuration. Each SNS Publish attempt waits up to 5 seconds for a connection and 30 seconds for a response. The overall cutoff is the publisher Lambda timeout of 120 seconds, and that timeout is not configurable via props today.

When `failureDetection.enabled` is `true`, the stack gets CloudWatch alarms on the publisher `Errors` and `Throttles` metrics. When `saturationDetection.enabled` is `true`, the stack gets p95 and p99 Duration alarms. Each Duration threshold is the 120 second timeout multiplied by 0.8 or 0.9. Both detections stay off unless enabled. This library does not create an alarm topic.

## Installation

### npm

```bash
npm install event-email-notifier
```

### yarn

```bash
yarn add event-email-notifier
```

### pnpm

```bash
pnpm add event-email-notifier
```

## Usage

### Minimal deployable app

```typescript
import { App, Stack, type StackProps } from 'aws-cdk-lib';
import { Rule } from 'aws-cdk-lib/aws-events';
import { Topic } from 'aws-cdk-lib/aws-sns';
import { Construct } from 'constructs';
import { EventEmailNotifier } from 'event-email-notifier';

class NotifierStack extends Stack {
  constructor(scope: Construct, id: string, props: StackProps) {
    super(scope, id, props);

    const topic = new Topic(this, 'AlertTopic');
    const rule = new Rule(this, 'PipelineRule', {
      eventPattern: {
        source: ['aws.codepipeline'],
      },
    });

    rule.addTarget(new EventEmailNotifier(topic, {
      subject: 'Pipeline failed',
    }));
  }
}

const app = new App();

new NotifierStack(app, 'NotifierStack', {
  env: {
    account: process.env.CDK_DEFAULT_ACCOUNT,
    region: process.env.CDK_DEFAULT_REGION,
  },
});

app.synth();
```

Deploy checklist:

1. Install this package and peers (`aws-cdk-lib`, `constructs`, `lambda-failure-detector`, `lambda-saturation-detector`) in your CDK app.
2. After deploy, subscribe the email addresses to the SNS topic. This construct does not create subscriptions.
3. From the CDK app: `npx cdk deploy NotifierStack`

### Subject from the event

```typescript
import { EventField, RuleTargetInput } from 'aws-cdk-lib/aws-events';

rule.addTarget(new EventEmailNotifier(topic, {
  subject: EventField.fromPath('$.detail.state'),
  message: RuleTargetInput.fromObject({
    pipeline: EventField.fromPath('$.detail.pipeline'),
    state: EventField.fromPath('$.detail.state'),
  }),
}));
```

`RuleTargetInput.fromEventPath('$.detail.state')` sets the same kind of subject. `RuleTargetInput.fromText('Pipeline failed')` sets a static subject.

### Message attributes

```typescript
import { EventField } from 'aws-cdk-lib/aws-events';

rule.addTarget(new EventEmailNotifier(topic, {
  subject: 'Pipeline failed',
  messageAttributes: [
    {
      name: 'eventType',
      value: EventField.fromPath('$.detail-type'),
    },
    {
      name: 'attempt',
      value: 1,
      dataType: 'Number',
    },
  ],
}));
```

### Protocol-specific message bodies

```typescript
import { RuleTargetInput } from 'aws-cdk-lib/aws-events';

rule.addTarget(new EventEmailNotifier(topic, {
  subject: 'Pipeline failed',
  messageStructure: 'json',
  message: RuleTargetInput.fromObject({
    default: 'Check the pipeline',
    email: 'Open the failed pipeline in the console',
  }),
}));
```

### FIFO topic

```typescript
import { Topic } from 'aws-cdk-lib/aws-sns';

const fifoTopic = new Topic(stack, 'AlertFifoTopic', {
  fifo: true,
  contentBasedDeduplication: true,
});

rule.addTarget(new EventEmailNotifier(fifoTopic, {
  subject: 'Pipeline failed',
  messageGroupId: 'pipeline-alerts',
}));
```

### Failure detection

Alarms are created only when `enabled` is `true`. This construct does not create an SNS topic. Pass an existing topic as `alarmTopic` to notify it. Omit `alarmTopic` to leave the alarms without an action.

```typescript
import { Topic } from 'aws-cdk-lib/aws-sns';

const alarmTopic = new Topic(stack, 'AlarmTopic');

rule.addTarget(new EventEmailNotifier(topic, {
  subject: 'Pipeline failed',
  failureDetection: {
    enabled: true,
    alarmTopic,
  },
}));
```

### Saturation detection

Duration alarms are created only when `enabled` is `true`. The p95 threshold is 80% of the 120 second publisher timeout. The p99 threshold is 90% of that timeout. This construct does not create an SNS topic. Pass an existing topic as `alarmTopic` to notify it. Omit `alarmTopic` to leave the alarms without an action.

```typescript
import { Topic } from 'aws-cdk-lib/aws-sns';

const alarmTopic = new Topic(stack, 'AlarmTopic');

rule.addTarget(new EventEmailNotifier(topic, {
  subject: 'Pipeline failed',
  saturationDetection: {
    enabled: true,
    alarmTopic,
  },
}));
```

## Options

| Name | Type | Default | Description |
| --- | --- | --- | --- |
| `subject` | `string \| events.RuleTargetInput` | _(required)_ | SNS email subject. A string or `RuleTargetInput.fromText` is sanitized at synthesis. An event path is sanitized when the Lambda runs. An object subject fails that invocation |
| `message` | `events.RuleTargetInput` | entire EventBridge event | SNS message body. Strings are published as-is. Other values are JSON |
| `messageAttributes` | `EventEmailNotifierMessageAttribute[]` | none | SNS message attributes for subscription filters. Each `value` is a string, a number, or `RuleTargetInput`. `dataType` is `String` or `Number` |
| `messageStructure` | `'json'` | same body for every protocol | Set to `json` to publish a protocol-specific body. `message` is required and must be a JSON object with a string `default` key |
| `messageGroupId` | `string \| events.RuleTargetInput` | none | Required for a FIFO topic. A string, an event path, or `RuleTargetInput` |
| `messageDeduplicationId` | `string \| events.RuleTargetInput` | none | Optional FIFO deduplication id. Omit it when the topic uses content-based deduplication |
| `deadLetterQueue` | `sqs.IQueue` | none | EventBridge target DLQ in the same region as the rule |
| `retryAttempts` | `number` | `185` | EventBridge retry attempts |
| `maxEventAge` | `Duration` | `24 hours` | Maximum event age for retries |
| `failureDetection.enabled` | `boolean` | `false` | Create CloudWatch alarms on publisher `Errors` and `Throttles` |
| `failureDetection.alarmTopic` | `sns.ITopic` | none | Existing topic notified when a failure alarm enters ALARM |
| `saturationDetection.enabled` | `boolean` | `false` | Create p95 and p99 Duration alarms from the publisher timeout |
| `saturationDetection.alarmTopic` | `sns.ITopic` | none | Existing topic notified when a saturation alarm enters ALARM |

## API

See [API.md](API.md).

## Requirements

- Node.js `>= 20.0.0`
- `aws-cdk-lib` `^2.272.0`
- `constructs` `^10.5.1`
- `lambda-failure-detector` `^0.4.4`
- `lambda-saturation-detector` `^0.2.4`

## Notes

- A subject taken from the event is inserted by the EventBridge input transformer. EventBridge does not escape quotes or control characters in that value. If the target input is no longer valid JSON, the Lambda is not invoked and cannot trim the subject.
- The publisher role can call `sns:Publish` on every topic passed to this construct in the same stack. A second topic adds another publish statement on that same role.
- A dead-letter queue in the same account receives `sqs:SendMessage` for this rule. A queue in another account does not, so that permission stays on the queue policy. The queue and the rule must be in the same region.
- SNS FIFO topics accept `messageGroupId` and `messageDeduplicationId`. FIFO topics do not deliver to email subscriptions.

## Troubleshooting

- If no email arrives, confirm the topic has an email subscription. This library does not add one. Then check the publisher Lambda log group (`/aws/lambda/<function name>`) and, when `deadLetterQueue` is set, that queue.
- An invocation error that says the subject has no non-control character means the event value was empty after sanitization. The invocation fails so a configured dead-letter queue can capture it.

## License

This project is licensed under the (Apache-2.0) License.
