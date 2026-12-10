import type { CfnResource } from "aws-cdk-lib";
import { isRecord } from "../core/check.js";

/** Why a resource can't be read when {@link propertiesOf} finds nothing. */
export const UNEXPOSED = "this aws-cdk-lib doesn't expose its properties (cfnProperties)";

/**
 * A resource's properties as it holds them, or `undefined` if aws-cdk-lib
 * stops exposing them. A plain `CfnResource` holds them under CloudFormation's
 * names; an L1 such as `CfnStateMachine` under its prop names.
 *
 * `cfnProperties` is protected, and a generic `CfnResource` has no other way to
 * read its properties. Protected members are part of aws-cdk-lib's API, unlike
 * the `_`-prefixed internals, and the tests prove this one at the floor and at
 * the newest release: if it goes away, they fail.
 */
export function propertiesOf(resource: CfnResource): Record<string, unknown> | undefined {
  const { cfnProperties: properties } = resource as unknown as { cfnProperties: unknown };
  return isRecord(properties) ? properties : undefined;
}
