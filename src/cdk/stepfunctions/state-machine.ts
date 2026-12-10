import { Stack } from "aws-cdk-lib";
import { propertiesOf, UNEXPOSED } from "../properties.js";
import { parseRendered, type Unparsed } from "../rendered-json.js";
import type { RequestSource } from "../source.js";
import { dynamoTasks } from "./definition.js";

/** Why a state machine's definition can't be read at synth. */
type Unreadable = "s3" | Unparsed;

/**
 * A property by its CloudFormation name. A `CfnStateMachine` holds its
 * properties under its prop names (`definitionString`), and a plain
 * `CfnResource` of the type under CloudFormation's (`DefinitionString`). An
 * L1's `renderProperties` maps one to the other, but it validates every
 * property first, and throws on a value that CDK resolves only at synth.
 */
const property = (properties: Record<string, unknown>, name: `Definition${string}`): unknown =>
  properties[name] ?? properties[`d${name.slice(1)}`];

/**
 * The definition as JSON, or why it can't be read. A `Definition` object is
 * rendered as `DefinitionString` would be, so a token in it, such as the
 * partition in a task's `Resource`, reads the same in both.
 */
function definitionOf(
  properties: Record<string, unknown>,
  stack: Stack,
): { parsed: unknown } | Unreadable {
  if (property(properties, "DefinitionS3Location") !== undefined) return "s3";
  const definition = property(properties, "Definition");
  const text =
    definition === undefined
      ? property(properties, "DefinitionString")
      : stack.toJsonString(definition);
  return parseRendered(stack.resolve(text));
}

const UNREADABLE: Readonly<Record<Unreadable, string>> = {
  s3: "its definition is in S3 (definitionS3Location)",
  intrinsic: "its definition is a CloudFormation intrinsic, not JSON text",
  json: "its definition isn't valid JSON",
};

/**
 * Each DynamoDB task in a state machine's definition, through either the
 * optimised integration or the SDK one, in JSONPath (`Parameters`) or JSONata
 * (`Arguments`). Matched by type alone, so a plain `CfnResource` of this type
 * is read like a `CfnStateMachine`.
 */
export const stateMachines: RequestSource = {
  matches: (resource) => resource.cfnResourceType === "AWS::StepFunctions::StateMachine",
  noun: "state machine",
  read(resource) {
    const properties = propertiesOf(resource);
    if (properties === undefined) return { unreadable: UNEXPOSED };
    const stack = Stack.of(resource);
    const read = definitionOf(properties, stack);
    if (typeof read === "string") return { unreadable: UNREADABLE[read] };
    const substitutions = Object.keys(
      (stack.resolve(property(properties, "DefinitionSubstitutions")) ?? {}) as object,
    );
    return dynamoTasks(read.parsed, substitutions).map((task) => ({
      label: `state "${task.state}" (dynamodb:${task.action}) ${task.field}`,
      operation: task.action,
      value: task.payload,
    }));
  },
};
