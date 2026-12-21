/** Offline ranking evidence comparison. No DynamoDB API, credential access, or deploy authority. */
import {isDeepStrictEqual} from 'node:util';

export function rankingReadback(snapshot, expectedTable, versionedTemplate) {
  const hold = reason => ({status:'HOLD',reason});
  const data = versionedTemplate?.Resources?.Data;
  const candidates = data?.Properties?.GlobalSecondaryIndexes;
  if (data?.Type !== 'AWS::DynamoDB::Table' || data.DeletionPolicy !== 'Retain' ||
      data.UpdateReplacePolicy !== 'Retain' || typeof expectedTable?.arn !== 'string' ||
      typeof expectedTable?.name !== 'string' || !Array.isArray(candidates)) return hold('TEMPLATE_OR_SCOPE');
  const arn = /^arn:aws:dynamodb:ap-northeast-1:[0-9]{12}:table\/([A-Za-z0-9_.-]{3,255})$/.exec(expectedTable.arn);
  if (!arn || arn[1] !== expectedTable.name) return hold('TEMPLATE_OR_SCOPE');
  const definitions = candidates.filter(entry => entry?.IndexName === 'ScoreRankingV1');
  if (definitions.length !== 1) return hold('TEMPLATE_OR_SCOPE');
  const table = snapshot?.Table;
  if (table?.TableArn !== expectedTable.arn || table?.TableName !== expectedTable.name ||
      (data.Properties.TableName && table.TableName !== data.Properties.TableName)) return hold('TABLE_IDENTITY');
  if (table.TableStatus !== 'ACTIVE') return hold('TABLE_NOT_ACTIVE');
  if (!isDeepStrictEqual(table.KeySchema, data.Properties.KeySchema)) return hold('TABLE_KEYS');
  if (!Array.isArray(table.GlobalSecondaryIndexes)) return hold('INDEX_NOT_OBSERVED');
  const matches = table.GlobalSecondaryIndexes.filter(entry => entry?.IndexName === definitions[0].IndexName);
  if (matches.length !== 1 || matches[0].IndexArn !== table.TableArn + '/index/' + definitions[0].IndexName)
    return hold('INDEX_IDENTITY');
  const index = matches[0], definition = definitions[0];
  if (index.IndexStatus !== 'ACTIVE' || index.Backfilling === true ||
      (Object.hasOwn(index,'Backfilling') && index.Backfilling !== false)) return hold('INDEX_NOT_ACTIVE');
  const projection = (p) => !Array.isArray(p?.NonKeyAttributes) ? null :
    {ProjectionType:p.ProjectionType,NonKeyAttributes:[...p.NonKeyAttributes].sort()};
  const publicProjection={ProjectionType:'INCLUDE',NonKeyAttributes:['displayName','publicScore']};
  if (!isDeepStrictEqual(index.KeySchema,definition.KeySchema) ||
      !isDeepStrictEqual(projection(definition.Projection),publicProjection) || !isDeepStrictEqual(projection(index.Projection),publicProjection))
    return hold('INDEX_SHAPE');
  if (!definition.OnDemandThroughput || !isDeepStrictEqual(index.OnDemandThroughput,definition.OnDemandThroughput))
    return hold('INDEX_CEILINGS');
  return {status:'SHAPE_AND_ACTIVE_READBACK_ONLY',reason:'IAM_BILLING_QUERY_AND_PROPAGATION_UNPROVEN'};
}
