import { DynamoDBClient, DescribeTableCommand } from '@aws-sdk/client-dynamodb'
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  UpdateCommand,
  DeleteCommand,
  BatchWriteCommand,
  BatchGetCommand,
} from '@aws-sdk/lib-dynamodb'
import { S3Client, GetBucketLocationCommand } from '@aws-sdk/client-s3'

export function createDynamoClient(config) {
  const base = new DynamoDBClient({
    region: config.awsRegion || 'ap-southeast-2',
    ...(config.profile ? { profile: config.profile } : {}),
    maxAttempts: 3,
  })
  return DynamoDBDocumentClient.from(base, {
    marshallOptions: { removeUndefinedValues: true, convertEmptyValues: false },
    unmarshallOptions: { wrapNumbers: false },
  })
}

export async function getItemConsistent(docClient, tableName, key) {
  const resp = await docClient.send(
    new GetCommand({ TableName: tableName, Key: key, ConsistentRead: true })
  )
  return resp.Item || null
}

export async function putItem(docClient, tableName, item, conditionExpression, exprNames, exprValues) {
  const cmd = {
    TableName: tableName,
    Item: item,
    ...(conditionExpression ? { ConditionExpression: conditionExpression } : {}),
    ...(exprNames ? { ExpressionAttributeNames: exprNames } : {}),
    ...(exprValues ? { ExpressionAttributeValues: exprValues } : {}),
  }
  await docClient.send(new PutCommand(cmd))
  return item
}

export async function updateItem(docClient, tableName, params) {
  const resp = await docClient.send(
    new UpdateCommand({ TableName: tableName, ReturnValues: 'ALL_NEW', ...params })
  )
  return resp.Attributes || null
}

export async function deleteItem(docClient, tableName, key, conditionExpression, exprNames, exprValues) {
  await docClient.send(
    new DeleteCommand({
      TableName: tableName,
      Key: key,
      ...(conditionExpression ? { ConditionExpression: conditionExpression } : {}),
      ...(exprNames ? { ExpressionAttributeNames: exprNames } : {}),
      ...(exprValues ? { ExpressionAttributeValues: exprValues } : {}),
    })
  )
}

export async function batchGetConsistent(docClient, tableName, keys) {
  if (!keys.length) return []
  const results = []
  for (let i = 0; i < keys.length; i += 100) {
    let pending = keys.slice(i, i + 100)
    for (let attempt = 0; attempt < 4 && pending.length; attempt++) {
      const resp = await docClient.send(
        new BatchGetCommand({
          RequestItems: {
            [tableName]: { Keys: pending, ConsistentRead: true },
          },
        })
      )
      results.push(...(resp.Responses?.[tableName] || []))
      pending = resp.UnprocessedKeys?.[tableName]?.Keys || []
    }
  }
  return results
}

export async function batchWriteAll(docClient, tableName, putItems = [], deleteKeys = []) {
  const requests = [
    ...putItems.map((Item) => ({ PutRequest: { Item } })),
    ...deleteKeys.map((Key) => ({ DeleteRequest: { Key } })),
  ]
  for (let i = 0; i < requests.length; i += 25) {
    let pending = requests.slice(i, i + 25)
    for (let attempt = 0; attempt < 4 && pending.length; attempt++) {
      const resp = await docClient.send(
        new BatchWriteCommand({
          RequestItems: { [tableName]: pending },
        })
      )
      pending = resp.UnprocessedItems?.[tableName] || []
      if (pending.length) {
        await new Promise((r) => setTimeout(r, 50 * 2 ** attempt))
      }
    }
    if (pending.length) {
      throw new Error(`DYNAMO_BATCH_UNPROCESSED:${tableName}`)
    }
  }
}

export async function checkDynamoTable(config, tableName, timeoutMs = 3000) {
  if (!tableName) return 'unconfigured'
  const client = new DynamoDBClient({
    region: config.awsRegion || 'ap-southeast-2',
    ...(config.profile ? { profile: config.profile } : {}),
    maxAttempts: 2,
  })
  try {
    const resp = await client.send(
      new DescribeTableCommand({ TableName: tableName }),
      { abortSignal: AbortSignal.timeout(timeoutMs) }
    )
    return resp.Table?.TableStatus === 'ACTIVE' ? 'ok' : 'unavailable'
  } catch (error) {
    if (error.name === 'TimeoutError' || error.name === 'AbortError') return 'timeout'
    return 'unavailable'
  } finally {
    client.destroy()
  }
}

export async function checkS3Bucket(config, timeoutMs = 3000) {
  if (!config.bucket) return 'unconfigured'
  const s3 = new S3Client({
    region: config.awsRegion || 'ap-southeast-2',
    ...(config.profile ? { profile: config.profile } : {}),
    maxAttempts: 2,
  })
  try {
    const resp = await s3.send(
      new GetBucketLocationCommand({ Bucket: config.bucket }),
      { abortSignal: AbortSignal.timeout(timeoutMs) }
    )
    return resp.LocationConstraint === config.awsRegion ? 'ok' : 'wrong_region'
  } catch (error) {
    if (error.name === 'TimeoutError' || error.name === 'AbortError') return 'timeout'
    return 'unavailable'
  } finally {
    s3.destroy()
  }
}
