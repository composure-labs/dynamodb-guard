<a href="https://github.com/composure-labs">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/composure-labs/.github/main/brand/lockup-labs-dark.svg">
    <img alt="Composure Labs" src="https://raw.githubusercontent.com/composure-labs/.github/main/brand/lockup-labs-light.svg" height="36">
  </picture>
</a>

# @composure-labs/dynamodb-guard

[![npm version](https://img.shields.io/npm/v/@composure-labs/dynamodb-guard)](https://www.npmjs.com/package/@composure-labs/dynamodb-guard)
[![npm downloads](https://img.shields.io/npm/dm/@composure-labs/dynamodb-guard)](https://www.npmjs.com/package/@composure-labs/dynamodb-guard)
[![CI](https://github.com/composure-labs/dynamodb-guard/actions/workflows/ci.yml/badge.svg)](https://github.com/composure-labs/dynamodb-guard/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-0f0d0c)](LICENSE)

**Catch DynamoDB expression mistakes before deploy.**

DynamoDB rejects a request whose expression names a [reserved word](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/ReservedWords.html) (`status`, `metrics`, `name`, `data` and about 570 more) without an `ExpressionAttributeNames` alias:

```
ValidationException: Invalid UpdateExpression: Attribute name is a reserved keyword; reserved keyword: metrics
```

Nothing catches this before the first real call. `cdk synth` accepts it, and unit tests with mocked clients accept any string. The same is true of names that must be aliased for other reasons, `#aliases` with no definition, and definitions that nothing uses.

## Getting started

```sh
npm i -D @composure-labs/dynamodb-guard
```

Then pick the guard for where your expressions are written. Most projects want more than one; they all run the same checker.

| To check                                                        | Import                                                      | Also needs                                         |
| --------------------------------------------------------------- | ----------------------------------------------------------- | -------------------------------------------------- |
| Requests your handlers send, in unit tests with a mocked client | [`/testing`](#handler-code-in-unit-tests-testing)           | Nothing                                            |
| Step Functions definitions and `AwsCustomResource`s, at synth   | [`/cdk`](#step-functions-and-custom-resources-at-synth-cdk) | `aws-cdk-lib` and `constructs`, as any CDK app has |
| Literal requests, in the editor and lint                        | [`/eslint`](#lint-eslint)                                   | `eslint` 8.57 or later, with flat config           |
| A request you have in hand, from your own code or tooling       | [the root](#the-checker)                                    | Nothing                                            |

It needs Node.js 22 or later. See [Compatibility](#compatibility) for the versions each peer must be.

## Guards, not runtime checks

Every guard here runs **before deploy**: in the editor, in lint, in unit tests or at synth. Nothing in this package runs in production. Once a request reaches DynamoDB, DynamoDB reports the mistake itself. A guard's job is to move that report to before deploy.

| Where the expression is written                  | Guard      | Fails at             |
| ------------------------------------------------ | ---------- | -------------------- |
| Step Functions definitions, `AwsCustomResource`s | `/cdk`     | `cdk synth` (CI)     |
| Handler code, including names built at runtime   | `/testing` | Unit tests (CI)      |
| A literal in any code                            | `/eslint`  | The editor, and lint |

The root entry point is the checker all three build on. It has no dependencies. `/testing` has none either, so neither needs CDK or ESLint installed. The `/cdk` and `/eslint` entry points need their optional peers.

## The checker

Every guard runs the same checker, which you can also call directly. It is specified by DynamoDB itself: [`test/corpus/`](test/corpus/) records what the real service accepts and rejects, and the checker is tested against that recording.

```ts
import { assertRequest, checkRequest } from "@composure-labs/dynamodb-guard";

assertRequest({
  UpdateExpression: "SET #status = :completed, metrics = :metrics",
  ExpressionAttributeNames: { "#status": "status" },
  ExpressionAttributeValues: { ":completed": "done", ":metrics": {} },
});
// DynamoExpressionError: DynamoDB would reject this request:
// UpdateExpression: "metrics" is a reserved word; alias it: ExpressionAttributeNames { "#metrics": "metrics" }.
//   SET #status = :completed, metrics = :metrics
//                             ^^^^^^^
//   See https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/ReservedWords.html
```

`checkRequest` returns the violations instead of throwing. It reads only the expression fields, the two attribute maps and the two return-values fields, so an SDK command's input can be passed as it is. Both functions take the operation as an optional second argument, in any spelling (`"PutItem"`, `"PutCommand"`, `"putItem"`). Without it, the return-values fields aren't checked, because what they accept depends on the operation. It reports:

| Kind                                                     | DynamoDB rejects                                                                                                                                                |
| -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `reserved-word`                                          | an unaliased [reserved word](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/ReservedWords.html), in any letter case                           |
| `must-alias`                                             | an unaliased name that isn't an ASCII letter followed by letters, digits or `_` (`1abc`, `my-attr`, `_u`, `café`)                                               |
| `undefined-alias` / `unused-alias`                       | a placeholder with no map entry, or a map entry no expression in the request uses                                                                               |
| `names-without-expression` / `values-without-expression` | either map on a request with no expression                                                                                                                      |
| `kind-grammar`                                           | syntax valid elsewhere but not here: `OR` in a key condition, `if_not_exists()` in a condition                                                                  |
| `argument-count`                                         | a function with the wrong number of arguments (`attribute_exists(a, b)`, `begins_with(a)`)                                                                      |
| `overlapping-paths`                                      | two update actions, or two paths in a projection, that overlap (`a` and `a.b`)                                                                                  |
| `limit`                                                  | over 4 KB, 300 operators, 100 `IN` operands or a 255-byte placeholder                                                                                           |
| `syntax`                                                 | anything else it can't parse; like DynamoDB, it stops at the first                                                                                              |
| `return-values`                                          | a `ReturnValues` the operation doesn't take (`ALL_NEW` on `PutItem` or `DeleteItem`), or a `ReturnValuesOnConditionCheckFailure` other than `NONE` or `ALL_OLD` |

`checkExpression(expression, kind)` checks one expression on its own, where you have an expression but no request. `kind` is `"update"`, `"condition"`, `"keyCondition"`, `"filter"` or `"projection"`. It reports names, grammar and limits, but not placeholders or overlapping paths, because both depend on the rest of the request:

```ts
import { checkExpression } from "@composure-labs/dynamodb-guard";

checkExpression("SET status = :v", "update"); // one reserved-word violation
checkExpression("SET #s = :v", "update"); // [], though nothing defines #s
```

The root also exports the types: `DynamoRequest`, `Violation`, `ViolationKind`, `ViolationField`, `ExpressionField`, `ReturnValueField` and `ExpressionKind`. If you branch on a violation's `kind`, keep a `default` branch: a minor release can add kinds ([Versioning](#versioning)).

### The reserved-word list

The 573 words are a snapshot of [AWS's reserved-words page](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/ReservedWords.html), with the date it was taken at the top of [`src/core/reserved-words.ts`](src/core/reserved-words.ts). [`scripts/reserved-words.mjs`](scripts/reserved-words.mjs) compares the snapshot with the page and regenerates it. A maintainer runs it now and then; it isn't a CI gate, because it fetches the page and parses its HTML. AWS rarely changes the list, since a new reserved word breaks queries on existing tables. A word AWS adds ships in a minor release, and a word it removes in a patch.

### Limits

The checker reads the request and nothing else. DynamoDB also judges a request against the table and the data, and the checker can't see either:

- **The table.** A key condition on an attribute that isn't a key, or an `IndexName` that doesn't exist, passes. [#12](https://github.com/composure-labs/dynamodb-guard/issues/12) records why these checks wait for demand.
- **Types.** An operand of the wrong type, such as a number passed to `begins_with` or `ADD` on a string, passes. DynamoDB judges types against the values and the item.
- **Values.** The contents of `ExpressionAttributeValues`, and fields such as `Key` and `Item`, aren't checked.
- **The operation.** `ReturnValues` is checked only when the operation is known.
- **PartiQL.** `ExecuteStatement` is out of scope.

Some expressions DynamoDB accepts may still not mean what was meant. An unaliased `a.b` is a nested path, not an attribute named `a.b`. On the right of `SET`, `a-b` is a subtraction; the [lint preset](#lint-eslint) warns about that one. Like DynamoDB, the checker reports only the first syntax error in an expression.

Each guard has limits of its own, listed in its section below.

## Step Functions and custom resources, at synth (`/cdk`)

```ts
import { dynamodbExpressionPolicy } from "@composure-labs/dynamodb-guard/cdk";

const app = new App();
// ...stacks...
dynamodbExpressionPolicy(app);
```

The policy installs a CDK Aspect that reads every `AWS::StepFunctions::StateMachine` definition after synth and checks each DynamoDB task in it. It covers the optimised integrations (`DynamoUpdateItem`, `DynamoGetItem`, …) and the SDK ones (`CallAwsService`, `arn:aws:states:::aws-sdk:dynamodb:*`), in JSONPath `Parameters` and in JSONata `Arguments`. It looks at every state, including `Parallel` branches and inline or distributed `Map`s, and at each item of a transaction. Because it runs on the synthesised definition, an attribute name interpolated from a variable is checked like any other:

```
Error: Stack/Machine/Resource: DynamoDB would reject a request this state machine sends.
state "Complete" (dynamodb:updateItem) Parameters:
  UpdateExpression: "metrics" is a reserved word; alias it: ExpressionAttributeNames { "#metrics": "metrics" }.
    SET metrics = :m
        ^^^^^^^
    See https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/ReservedWords.html
```

It also checks each `AwsCustomResource` call to DynamoDB, whichever `service` form it names (`DynamoDB`, `dynamodb`, `@aws-sdk/client-dynamodb`), and whatever its `resourceType`. A call that CDK uses for both create and update is reported once, as `Update`:

```
Error: Stack/Seed/Resource/Default: DynamoDB would reject a request this custom resource sends.
Update (dynamodb:updateItem) parameters:
  UpdateExpression: "metrics" is a reserved word; alias it: ExpressionAttributeNames { "#metrics": "metrics" }.
    SET metrics = :m
        ^^^^^^^
    See https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/ReservedWords.html
```

`onViolation` chooses what happens:

- **`throw`** (the default) fails synth, listing every violation in the resource. It throws, not `Annotations.addError`, because only the CDK CLI acts on an error annotation: `app.synth()` and `Template.fromStack()` in a unit test would carry on.
- **`warn`** adds a warning to each resource instead, with the id `DYNAMODB_EXPRESSION_WARNING`, which `Annotations.of(scope).acknowledgeWarning(...)` accepts. To adopt the policy on an existing estate, run `warn`, fix the list, then switch to `throw`.

`reportUnchecked: true` adds an info annotation to each resource, listing what the policy couldn't check (see below). It is off by default, because in a large app every dynamic field adds a line to `cdk synth`.

On `aws-cdk-lib` releases that have `AspectPriority`, the policy runs after any Aspect that changes a definition. Older releases run Aspects in the order they were added, so call the policy last.

### What it can't see

A value whose text isn't known at synth is skipped, never guessed at. With `reportUnchecked`, each resource lists what it skipped, and any definition or call it couldn't read, in an info annotation:

- a JSONPath `.$` field (`"UpdateExpression.$": "States.Format(...)"`), a JSONata `{% %}` value, a CDK token, and a `DefinitionSubstitutions` placeholder. When an expression is skipped, the request's unused entries aren't reported, because the skipped expression may use them. When a map is skipped, undefined placeholders aren't reported, because the map may define them;
- a definition in S3 (`definitionS3Location`), or one that is a CloudFormation intrinsic other than `Fn::Join`;
- a custom resource call's `PhysicalResourceIdReference`, which only has a value at deploy;
- a definition or a custom resource call changed with `addPropertyOverride`, which the policy doesn't read;
- a custom resource whose `service` isn't literal text, because nothing at synth says it calls DynamoDB, and one whose calls are all intrinsics, for the same reason;
- expressions in Lambda code (use `/testing`), AppSync resolvers and PartiQL statements.

## Handler code, in unit tests (`/testing`)

Unit tests with a mocked client accept any string, so a handler that sends DynamoDB a bad expression passes its tests and fails on its first real call. `/testing` checks every request the mock recorded. Because it reads what was actually sent, a name built at runtime is checked like a literal one.

```ts
import { mockClient } from "aws-sdk-client-mock";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import { assertValidDynamoRequests } from "@composure-labs/dynamodb-guard/testing";

const ddb = mockClient(DynamoDBDocumentClient);

// In a setup file, this guards every test, so nobody has to remember to.
afterEach(() => {
  assertValidDynamoRequests(ddb);
  ddb.reset();
});
```

```
Error: DynamoDB would reject a request:
call 0 (UpdateCommand):
  UpdateExpression: "metrics" is a reserved word; alias it: ExpressionAttributeNames { "#metrics": "metrics" }.
    SET #status = :completed, metrics = :metrics
                              ^^^^^^^
    See https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/ReservedWords.html
```

It has no peer dependencies, and it doesn't import a mocking library. It reads the source by shape:

- an [`aws-sdk-client-mock`](https://github.com/m-radzikowski/aws-sdk-client-mock) stub, or anything whose `calls()` returns `{ args }` records;
- a Vitest or Jest mock function, such as `vi.spyOn(client, "send")`. Clear it after each check (`mockClear()`, or `clearMocks: true`), as `ddb.reset()` does above, or each test re-checks every call before it;
- an array of SDK commands, or of their inputs.

Requests are found by shape too, so `DynamoDBClient`, `DynamoDBDocumentClient` and wrappers that keep the SDK's input shape all work. That includes each item of a transaction and each table of a `BatchGetItem`. A `GetItem`'s `ExpressionAttributeValues` is ignored, because the SDK drops it without sending it.

The guard comes in three forms:

- `assertValidDynamoRequests(source)` throws, listing every rejected request.
- `rejectedDynamoRequests(source)` returns them, each with its call number, command name, path and violations.
- `dynamodbGuardMatchers` is for `expect.extend`, and gives `expect(ddb).toHaveOnlyValidDynamoRequests()`. The matcher's type is yours to declare:

  ```ts
  expect.extend(dynamodbGuardMatchers);
  declare module "vitest" {
    interface Matchers {
      toHaveOnlyValidDynamoRequests(): void;
    }
  }
  ```

It can't see code paths no test runs, clients that aren't mocked, or PartiQL statements. A test against real DynamoDB or DynamoDB Local doesn't need a guard, because the service rejects the request itself.

## Lint (`/eslint`)

```js
// eslint.config.js
import dynamodbGuard from "@composure-labs/dynamodb-guard/eslint";

export default [
  // ...your config...
  dynamodbGuard.configs.recommended,
];
```

The rule `dynamodb-guard/valid-expressions` runs the same checker over every DynamoDB request written as an object literal, and reports each violation at the token:

```
4:48  error  "metrics" is a reserved word; alias it: ExpressionAttributeNames { "#metrics": "metrics" }.  dynamodb-guard/valid-expressions
```

An object counts as a DynamoDB request when it has a request field and something else that says DynamoDB. `ConditionExpression`, `FilterExpression` and `ProjectionExpression` exist in other AWS APIs, so on their own they aren't enough. The rule recognises:

- an object with `UpdateExpression` or `KeyConditionExpression`;
- an object with any expression and a sibling `TableName` or `ExpressionAttribute*`;
- an argument to `new …Command(…)` or a CDK `Dynamo*` task, including the camelCase props (`updateExpression`, `expressionAttributeNames`);
- a transaction item's `Update`, `ConditionCheck`, `Put`, `Delete` or `Get`;
- a table of a `BatchGetItem`'s `RequestItems`, under a literal or computed key;
- the `parameters` of an `AwsCustomResource` call whose literal `service` names DynamoDB.

How it treats each kind of value:

- **Expressions and maps written as literals** are checked together, as a request.
- **An `IN` list the code builds** (`` `t IN (${placeholders.join(", ")})` ``) is accepted: when every interpolation sits in an `IN ( … )` operand list, the rest of the expression is checked, but no placeholder is reported unused, and the list's own operands and their count aren't checked.
- **A ternary between literals** (`f ? "SET a = :a" : "REMOVE a"`, or `undefined` for no expression) is checked branch by branch, each as the request it would send. When more than one field branches, their conditions may be related, so the rule doesn't judge which placeholders go unused across them.
- **A value the rule can't read** (a variable, a computed key, a spread that may hold the maps) is left unchecked, and so is anything it could affect.
- **A map held in a `const`, or spread from one** (`ExpressionAttributeValues: values`, `{ ...base, ":m": m }`), is read from the `const`'s object literal, when nothing else can change it: it isn't exported, and every use is a request's map or a spread into another object. A spread or computed key the rule can't read leaves the map open: its listed entries are still checked for use, but no placeholder is reported missing.
- **`ExpressionAttributeValues` on a `GetItem` or a `BatchGetItem` table** is ignored, because the SDK drops it.
- **`ReturnValues`** is checked when the rule knows the operation: from the command or CDK task it's passed to (`new PutCommand(…)`, `DynamoPutItem`), a v2 Document client method (`docClient.put(…)`), the transaction item it sits in, or the `action` of the `AwsCustomResource` call it's in. A string literal or an enum member (`ReturnValue.ALL_NEW`, `DynamoReturnValues.ALL_NEW`) is read. Parameters built away from the call aren't, because nothing there says the operation.

Options:

| Option          | Default | Effect                                                                                                                                                                                                                                       |
| --------------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `reportDynamic` | `true`  | Reports an expression assembled with `${}` or `+`, whose names can't be checked, other than an `IN` list the code builds. The fix is one string, with each name that varies as a `#placeholder`. Turn it off to accept assembled expressions |
| `aliasAll`      | `false` | Reports every attribute name not written as a `#placeholder`, reserved or not, so the bug can't be written at all. It needs no word list                                                                                                     |

The rule can't see a name that arrives through a variable. `/testing` checks those, using what the code actually sent.

### `ambiguous-subtraction`

`recommended` also turns on `dynamodb-guard/ambiguous-subtraction`, as a warning. On the right of `SET`, `a-b` is a subtraction, so `SET total = my-attr` is valid and DynamoDB reads it as `my - attr`. When the author meant one attribute named `my-attr`, the update silently writes the wrong value. DynamoDB doesn't reject it, so it isn't a violation and the other guards don't report it. The rule warns about a `-` with no space on either side, between two bare names:

```
4:34  warning  "my-attr" is read as my - attr, a subtraction. Write "my - attr" if that is meant, or alias the name: ExpressionAttributeNames { "#my_attr": "my-attr" }.  dynamodb-guard/ambiguous-subtraction
```

To turn it off, set `"dynamodb-guard/ambiguous-subtraction": "off"` after the preset. `aliasAll` makes it redundant, since that option already reports the bare names.

Each rule's name, message IDs, options and presets are public API; its wording isn't. See [Versioning](#versioning) for what a minor release can add.

## Where this sits in the ecosystem

This is a **[Composure Labs](https://github.com/composure-labs)** package: first-party to [ComposureCDK](https://github.com/laazyj/composureCDK), but released on its own schedule. It depends on no ComposureCDK package, and works in any CDK app or test suite. Inside the `@composure-labs` scope, the name's prefix says what a package builds on:

| Prefix          | Builds on                                      |
| --------------- | ---------------------------------------------- |
| `composurecdk-` | ComposureCDK's builders (and so `aws-cdk-lib`) |
| `cdk-`          | plain `aws-cdk-lib`                            |
| _(none)_        | nothing IaC-specific                           |

This one has no prefix: its root entry point needs nothing IaC-specific. It is not related to [AWS CloudFormation Guard](https://github.com/aws-cloudformation/cloudformation-guard).

## Versioning

The package follows [semver](https://semver.org). [ADR-0001](docs/adr/0001-versioning-and-stable-api.md) sets out exactly what is covered; in short:

- **Stable:** the entry points and their exports; each violation's `kind`, `field`, `token` and `offset`; `DynamoExpressionError`'s `name` and `violations`; `DYNAMODB_EXPRESSION_WARNING`; options and their defaults; each lint rule's name, message IDs and presets.
- **Not stable:** the wording of messages, and the layout of the caret under a token. Match on `kind`, never on the text.
- **A minor release can add a check for a request DynamoDB rejects.** The check is backed by [recorded cases](test/corpus/), so it can only report code that would already fail when it runs. It may still turn a green build red after an upgrade; the release notes name every new check. To adopt one without blocking synth, run `/cdk` with `onViolation: "warn"` for a while.
- **A minor release can add a `ViolationKind`.** If you branch on `kind`, keep a `default` branch for kinds you don't know.
- **Only a major release reports, by default, something DynamoDB accepts**, adds a lint rule to a preset, or changes a default.
- **A minor release can drop a Node.js line that has reached its upstream end of life.** Raising a peer floor waits for a major.

The [design notes](docs/design.md) explain why the guards run before deploy and never in production.

## Compatibility

| Peer          | Range                              | Needed by                                                          |
| ------------- | ---------------------------------- | ------------------------------------------------------------------ |
| `aws-cdk-lib` | `^2.93.0`                          | `/cdk` only. The first release with `Annotations.addWarningV2`     |
| `constructs`  | `^10.0.0`                          | `/cdk` only                                                        |
| `eslint`      | `^8.57.0 \|\| ^9.0.0 \|\| ^10.0.0` | `/eslint` only, with flat config. 8.57 is ESLint 8's final release |
| Node.js       | `>=22`                             | The oldest Node.js release line still supported upstream           |

Every peer is optional, but npm still checks the range of a peer you already have: a project on ESLint 8.56 or earlier can't install this package, even for `/testing` alone. CI installs the package with none of them and loads the root and `/testing` entry points, then tests every entry point at the oldest version each range admits.

Ships ESM and CommonJS from one source, built by [tshy](https://github.com/isaacs/tshy). Types resolve under every `moduleResolution`, including `node10`.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for development setup, the gates, the project rules and how releases work.

## License

[MIT](LICENSE)
