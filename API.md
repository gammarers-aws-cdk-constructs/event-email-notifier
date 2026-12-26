# API Reference <a name="API Reference" id="api-reference"></a>


## Structs <a name="Structs" id="Structs"></a>

### EventEmailNotifierFailureDetectionProps <a name="EventEmailNotifierFailureDetectionProps" id="event-email-notifier.EventEmailNotifierFailureDetectionProps"></a>

Opt-in failure detection for {@link EventEmailNotifier}.

#### Initializer <a name="Initializer" id="event-email-notifier.EventEmailNotifierFailureDetectionProps.Initializer"></a>

```typescript
import { EventEmailNotifierFailureDetectionProps } from 'event-email-notifier'

const eventEmailNotifierFailureDetectionProps: EventEmailNotifierFailureDetectionProps = { ... }
```

#### Properties <a name="Properties" id="Properties"></a>

| **Name** | **Type** | **Description** |
| --- | --- | --- |
| <code><a href="#event-email-notifier.EventEmailNotifierFailureDetectionProps.property.alarmTopic">alarmTopic</a></code> | <code>aws-cdk-lib.aws_sns.ITopic</code> | Existing SNS topic notified when a failure alarm enters ALARM. |
| <code><a href="#event-email-notifier.EventEmailNotifierFailureDetectionProps.property.enabled">enabled</a></code> | <code>boolean</code> | Create `Errors` and `Throttles` alarms for the publisher Lambda. |

---

##### `alarmTopic`<sup>Optional</sup> <a name="alarmTopic" id="event-email-notifier.EventEmailNotifierFailureDetectionProps.property.alarmTopic"></a>

```typescript
public readonly alarmTopic: ITopic;
```

- *Type:* aws-cdk-lib.aws_sns.ITopic
- *Default:* no alarm action

Existing SNS topic notified when a failure alarm enters ALARM.

The construct does not create a topic. Omit it to leave the alarms without an action.

---

##### `enabled`<sup>Optional</sup> <a name="enabled" id="event-email-notifier.EventEmailNotifierFailureDetectionProps.property.enabled"></a>

```typescript
public readonly enabled: boolean;
```

- *Type:* boolean
- *Default:* false

Create `Errors` and `Throttles` alarms for the publisher Lambda.

---

### EventEmailNotifierMessageAttribute <a name="EventEmailNotifierMessageAttribute" id="event-email-notifier.EventEmailNotifierMessageAttribute"></a>

One SNS message attribute used for subscription filtering.

#### Initializer <a name="Initializer" id="event-email-notifier.EventEmailNotifierMessageAttribute.Initializer"></a>

```typescript
import { EventEmailNotifierMessageAttribute } from 'event-email-notifier'

const eventEmailNotifierMessageAttribute: EventEmailNotifierMessageAttribute = { ... }
```

#### Properties <a name="Properties" id="Properties"></a>

| **Name** | **Type** | **Description** |
| --- | --- | --- |
| <code><a href="#event-email-notifier.EventEmailNotifierMessageAttribute.property.name">name</a></code> | <code>string</code> | Attribute name. |
| <code><a href="#event-email-notifier.EventEmailNotifierMessageAttribute.property.value">value</a></code> | <code>number \| string \| aws-cdk-lib.aws_events.RuleTargetInput</code> | Attribute value. |
| <code><a href="#event-email-notifier.EventEmailNotifierMessageAttribute.property.dataType">dataType</a></code> | <code>string</code> | SNS data type. |

---

##### `name`<sup>Required</sup> <a name="name" id="event-email-notifier.EventEmailNotifierMessageAttribute.property.name"></a>

```typescript
public readonly name: string;
```

- *Type:* string

Attribute name.

Must follow SNS message attribute name rules.

---

##### `value`<sup>Required</sup> <a name="value" id="event-email-notifier.EventEmailNotifierMessageAttribute.property.value"></a>

```typescript
public readonly value: number | string | RuleTargetInput;
```

- *Type:* number | string | aws-cdk-lib.aws_events.RuleTargetInput

Attribute value.

A string or number is embedded in the target input. An event path such as
`events.EventField.fromPath('$.detail-type')` or a `RuleTargetInput` is
resolved by the EventBridge input transformer on each event.

---

##### `dataType`<sup>Optional</sup> <a name="dataType" id="event-email-notifier.EventEmailNotifierMessageAttribute.property.dataType"></a>

```typescript
public readonly dataType: string;
```

- *Type:* string
- *Default:* String

SNS data type.

---

### EventEmailNotifierProps <a name="EventEmailNotifierProps" id="event-email-notifier.EventEmailNotifierProps"></a>

Properties for {@link EventEmailNotifier}.

#### Initializer <a name="Initializer" id="event-email-notifier.EventEmailNotifierProps.Initializer"></a>

```typescript
import { EventEmailNotifierProps } from 'event-email-notifier'

const eventEmailNotifierProps: EventEmailNotifierProps = { ... }
```

#### Properties <a name="Properties" id="Properties"></a>

| **Name** | **Type** | **Description** |
| --- | --- | --- |
| <code><a href="#event-email-notifier.EventEmailNotifierProps.property.subject">subject</a></code> | <code>string \| aws-cdk-lib.aws_events.RuleTargetInput</code> | Email subject used when publishing to SNS. |
| <code><a href="#event-email-notifier.EventEmailNotifierProps.property.deadLetterQueue">deadLetterQueue</a></code> | <code>aws-cdk-lib.aws_sqs.IQueue</code> | SQS queue used as the EventBridge target dead-letter queue. |
| <code><a href="#event-email-notifier.EventEmailNotifierProps.property.failureDetection">failureDetection</a></code> | <code><a href="#event-email-notifier.EventEmailNotifierFailureDetectionProps">EventEmailNotifierFailureDetectionProps</a></code> | Opt-in CloudWatch alarms for publisher Lambda failures. |
| <code><a href="#event-email-notifier.EventEmailNotifierProps.property.maxEventAge">maxEventAge</a></code> | <code>aws-cdk-lib.Duration</code> | Maximum age of an event for EventBridge retries to this target. |
| <code><a href="#event-email-notifier.EventEmailNotifierProps.property.message">message</a></code> | <code>aws-cdk-lib.aws_events.RuleTargetInput</code> | Message body published to SNS. |
| <code><a href="#event-email-notifier.EventEmailNotifierProps.property.messageAttributes">messageAttributes</a></code> | <code><a href="#event-email-notifier.EventEmailNotifierMessageAttribute">EventEmailNotifierMessageAttribute</a>[]</code> | SNS message attributes published with the message. |
| <code><a href="#event-email-notifier.EventEmailNotifierProps.property.messageDeduplicationId">messageDeduplicationId</a></code> | <code>string \| aws-cdk-lib.aws_events.RuleTargetInput</code> | FIFO topic deduplication id. |
| <code><a href="#event-email-notifier.EventEmailNotifierProps.property.messageGroupId">messageGroupId</a></code> | <code>string \| aws-cdk-lib.aws_events.RuleTargetInput</code> | FIFO topic message group. |
| <code><a href="#event-email-notifier.EventEmailNotifierProps.property.messageStructure">messageStructure</a></code> | <code>string</code> | SNS `MessageStructure` used when publishing. |
| <code><a href="#event-email-notifier.EventEmailNotifierProps.property.retryAttempts">retryAttempts</a></code> | <code>number</code> | Maximum number of EventBridge retry attempts for this target. |
| <code><a href="#event-email-notifier.EventEmailNotifierProps.property.saturationDetection">saturationDetection</a></code> | <code><a href="#event-email-notifier.EventEmailNotifierSaturationDetectionProps">EventEmailNotifierSaturationDetectionProps</a></code> | Opt-in CloudWatch alarms when publisher duration nears the function timeout. |

---

##### `subject`<sup>Required</sup> <a name="subject" id="event-email-notifier.EventEmailNotifierProps.property.subject"></a>

```typescript
public readonly subject: string | RuleTargetInput;
```

- *Type:* string | aws-cdk-lib.aws_events.RuleTargetInput

Email subject used when publishing to SNS.

A string is sanitized when the stack is synthesized: control characters
(including newlines) are removed and the value is truncated to
{@link SNS_SUBJECT_MAX_LENGTH} characters.

An event value is sent through the input transformer and sanitized when
the publisher Lambda runs. Use `events.EventField.fromPath('$.detail.state')`
or `events.RuleTargetInput.fromEventPath('$.detail.state')`.
`events.RuleTargetInput.fromText` sets a static subject.
The value that reaches the Lambda must be a string. An object fails that invocation.

---

##### `deadLetterQueue`<sup>Optional</sup> <a name="deadLetterQueue" id="event-email-notifier.EventEmailNotifierProps.property.deadLetterQueue"></a>

```typescript
public readonly deadLetterQueue: IQueue;
```

- *Type:* aws-cdk-lib.aws_sqs.IQueue
- *Default:* no dead-letter queue

SQS queue used as the EventBridge target dead-letter queue.

The queue must be in the same region as the rule. In the same account,
EventBridge is granted `sqs:SendMessage` on that queue. A queue in another
account needs that permission on the queue policy.

---

##### `failureDetection`<sup>Optional</sup> <a name="failureDetection" id="event-email-notifier.EventEmailNotifierProps.property.failureDetection"></a>

```typescript
public readonly failureDetection: EventEmailNotifierFailureDetectionProps;
```

- *Type:* <a href="#event-email-notifier.EventEmailNotifierFailureDetectionProps">EventEmailNotifierFailureDetectionProps</a>
- *Default:* no failure alarms

Opt-in CloudWatch alarms for publisher Lambda failures.

---

##### `maxEventAge`<sup>Optional</sup> <a name="maxEventAge" id="event-email-notifier.EventEmailNotifierProps.property.maxEventAge"></a>

```typescript
public readonly maxEventAge: Duration;
```

- *Type:* aws-cdk-lib.Duration
- *Default:* Duration.hours(24)

Maximum age of an event for EventBridge retries to this target.

---

##### `message`<sup>Optional</sup> <a name="message" id="event-email-notifier.EventEmailNotifierProps.property.message"></a>

```typescript
public readonly message: RuleTargetInput;
```

- *Type:* aws-cdk-lib.aws_events.RuleTargetInput
- *Default:* the entire EventBridge event

Message body published to SNS.

The Lambda receives this value as the `message` field and publishes it.
Strings are published as-is. Other values are JSON-serialized.

---

##### `messageAttributes`<sup>Optional</sup> <a name="messageAttributes" id="event-email-notifier.EventEmailNotifierProps.property.messageAttributes"></a>

```typescript
public readonly messageAttributes: EventEmailNotifierMessageAttribute[];
```

- *Type:* <a href="#event-email-notifier.EventEmailNotifierMessageAttribute">EventEmailNotifierMessageAttribute</a>[]
- *Default:* no message attributes

SNS message attributes published with the message.

Subscription filter policies can match these attributes. Each value is a
string, a number, or a `RuleTargetInput` taken from the event.

---

##### `messageDeduplicationId`<sup>Optional</sup> <a name="messageDeduplicationId" id="event-email-notifier.EventEmailNotifierProps.property.messageDeduplicationId"></a>

```typescript
public readonly messageDeduplicationId: string | RuleTargetInput;
```

- *Type:* string | aws-cdk-lib.aws_events.RuleTargetInput
- *Default:* omitted; SNS uses content-based deduplication when that is enabled

FIFO topic deduplication id.

Optional when the topic has content-based deduplication. A string is
embedded in the target input. An event path or `RuleTargetInput` is
resolved on each event.

---

##### `messageGroupId`<sup>Optional</sup> <a name="messageGroupId" id="event-email-notifier.EventEmailNotifierProps.property.messageGroupId"></a>

```typescript
public readonly messageGroupId: string | RuleTargetInput;
```

- *Type:* string | aws-cdk-lib.aws_events.RuleTargetInput
- *Default:* omitted for a standard topic

FIFO topic message group.

Required when the topic is FIFO. A string is embedded in the target input.
An event path or `RuleTargetInput` is resolved on each event.

---

##### `messageStructure`<sup>Optional</sup> <a name="messageStructure" id="event-email-notifier.EventEmailNotifierProps.property.messageStructure"></a>

```typescript
public readonly messageStructure: string;
```

- *Type:* string
- *Default:* SNS uses the same body for every protocol

SNS `MessageStructure` used when publishing.

Set to `json` to send a protocol-specific body. `message` must then be a
JSON object with a string `default` key. Other keys such as `email` can
carry a different body for that protocol.

---

##### `retryAttempts`<sup>Optional</sup> <a name="retryAttempts" id="event-email-notifier.EventEmailNotifierProps.property.retryAttempts"></a>

```typescript
public readonly retryAttempts: number;
```

- *Type:* number
- *Default:* 185

Maximum number of EventBridge retry attempts for this target.

---

##### `saturationDetection`<sup>Optional</sup> <a name="saturationDetection" id="event-email-notifier.EventEmailNotifierProps.property.saturationDetection"></a>

```typescript
public readonly saturationDetection: EventEmailNotifierSaturationDetectionProps;
```

- *Type:* <a href="#event-email-notifier.EventEmailNotifierSaturationDetectionProps">EventEmailNotifierSaturationDetectionProps</a>
- *Default:* no saturation alarms

Opt-in CloudWatch alarms when publisher duration nears the function timeout.

---

### EventEmailNotifierSaturationDetectionProps <a name="EventEmailNotifierSaturationDetectionProps" id="event-email-notifier.EventEmailNotifierSaturationDetectionProps"></a>

Opt-in saturation detection for {@link EventEmailNotifier}.

#### Initializer <a name="Initializer" id="event-email-notifier.EventEmailNotifierSaturationDetectionProps.Initializer"></a>

```typescript
import { EventEmailNotifierSaturationDetectionProps } from 'event-email-notifier'

const eventEmailNotifierSaturationDetectionProps: EventEmailNotifierSaturationDetectionProps = { ... }
```

#### Properties <a name="Properties" id="Properties"></a>

| **Name** | **Type** | **Description** |
| --- | --- | --- |
| <code><a href="#event-email-notifier.EventEmailNotifierSaturationDetectionProps.property.alarmTopic">alarmTopic</a></code> | <code>aws-cdk-lib.aws_sns.ITopic</code> | Existing SNS topic notified when a saturation alarm enters ALARM. |
| <code><a href="#event-email-notifier.EventEmailNotifierSaturationDetectionProps.property.enabled">enabled</a></code> | <code>boolean</code> | Create p95 and p99 Duration alarms for the publisher Lambda. |

---

##### `alarmTopic`<sup>Optional</sup> <a name="alarmTopic" id="event-email-notifier.EventEmailNotifierSaturationDetectionProps.property.alarmTopic"></a>

```typescript
public readonly alarmTopic: ITopic;
```

- *Type:* aws-cdk-lib.aws_sns.ITopic
- *Default:* no alarm action

Existing SNS topic notified when a saturation alarm enters ALARM.

The construct does not create a topic. Omit it to leave the alarms without an action.

---

##### `enabled`<sup>Optional</sup> <a name="enabled" id="event-email-notifier.EventEmailNotifierSaturationDetectionProps.property.enabled"></a>

```typescript
public readonly enabled: boolean;
```

- *Type:* boolean
- *Default:* false

Create p95 and p99 Duration alarms for the publisher Lambda.

---

## Classes <a name="Classes" id="Classes"></a>

### EventEmailNotifier <a name="EventEmailNotifier" id="event-email-notifier.EventEmailNotifier"></a>

- *Implements:* aws-cdk-lib.aws_events.IRuleTarget

EventBridge rule target that emails via SNS with a custom subject.

EventBridge cannot customize the SNS email subject when SNS is the direct
target (it stays "AWS Notification Message"). This target routes through
Lambda so Publish can set Subject.

The Lambda event is `{ topicArn, subject, message }` built with an input
transformer. Optional `messageAttributes`, `messageStructure`,
`messageGroupId`, and `messageDeduplicationId` are included when set.
Static subjects are checked at synthesis. Subjects taken from the event
are checked on each invocation.

CDK keeps one publisher Lambda per stack for this publisher's uuid.
Every target in that stack invokes it, and the target input carries
that target's topic and subject.

Email subscriptions are not created here; manage them in the console or API.
This target does not change the topic resource policy.

*Example*

```typescript
rule.addTarget(new EventEmailNotifier(topic, {
  subject: 'Pipeline failed',
  message: events.RuleTargetInput.fromText('Check CodePipeline'),
}));
```


#### Initializers <a name="Initializers" id="event-email-notifier.EventEmailNotifier.Initializer"></a>

```typescript
import { EventEmailNotifier } from 'event-email-notifier'

new EventEmailNotifier(topic: ITopic, props: EventEmailNotifierProps)
```

| **Name** | **Type** | **Description** |
| --- | --- | --- |
| <code><a href="#event-email-notifier.EventEmailNotifier.Initializer.parameter.topic">topic</a></code> | <code>aws-cdk-lib.aws_sns.ITopic</code> | - SNS topic used for email delivery. |
| <code><a href="#event-email-notifier.EventEmailNotifier.Initializer.parameter.props">props</a></code> | <code><a href="#event-email-notifier.EventEmailNotifierProps">EventEmailNotifierProps</a></code> | - Subject, message, attributes, structure, FIFO ids, retry / DLQ, and optional detection. |

---

##### `topic`<sup>Required</sup> <a name="topic" id="event-email-notifier.EventEmailNotifier.Initializer.parameter.topic"></a>

- *Type:* aws-cdk-lib.aws_sns.ITopic

SNS topic used for email delivery.

---

##### `props`<sup>Required</sup> <a name="props" id="event-email-notifier.EventEmailNotifier.Initializer.parameter.props"></a>

- *Type:* <a href="#event-email-notifier.EventEmailNotifierProps">EventEmailNotifierProps</a>

Subject, message, attributes, structure, FIFO ids, retry / DLQ, and optional detection.

---

#### Methods <a name="Methods" id="Methods"></a>

| **Name** | **Description** |
| --- | --- |
| <code><a href="#event-email-notifier.EventEmailNotifier.bind">bind</a></code> | Bind this notifier as an EventBridge rule target (Lambda → SNS Publish). |

---

##### `bind` <a name="bind" id="event-email-notifier.EventEmailNotifier.bind"></a>

```typescript
public bind(rule: IRuleRef, id?: string): RuleTargetConfig
```

Bind this notifier as an EventBridge rule target (Lambda → SNS Publish).

The target input is an object with `topicArn`, `subject`, and `message`.
`messageAttributes`, `messageStructure`, `messageGroupId`, and `messageDeduplicationId` are included when those props are set.
The publisher Lambda is a CDK singleton function, shared per stack by a
fixed uuid. Each bind declares it under the rule, named after the target
`id`; that declaration does not add a resource.

###### `rule`<sup>Required</sup> <a name="rule" id="event-email-notifier.EventEmailNotifier.bind.parameter.rule"></a>

- *Type:* aws-cdk-lib.interfaces.aws_events.IRuleRef

Rule that will invoke the publisher Lambda.

---

###### `id`<sup>Optional</sup> <a name="id" id="event-email-notifier.EventEmailNotifier.bind.parameter.id"></a>

- *Type:* string

EventBridge target id from the rule, used to name the publisher declaration.

---





