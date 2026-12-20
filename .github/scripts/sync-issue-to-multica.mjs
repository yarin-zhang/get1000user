// 仓库新建 Issue 时，在 Multica 实例中新建一个对应的 Issue。由 .github/workflows/issue-multica.yml 在 issues.opened 事件中调用，不依赖第三方包。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const TITLE_MAX_LENGTH = 200

export function validateMulticaServerUrl(value) {
  let url
  try {
    url = new URL(value)
  } catch {
    throw new Error('MULTICA_SERVER_URL 不是有效 URL')
  }
  if (url.protocol !== 'https:') throw new Error('MULTICA_SERVER_URL 必须是 HTTPS 地址')
  return url.origin
}

export function validateUuid(name, value) {
  if (!UUID_PATTERN.test(String(value || ''))) throw new Error(`${name} 必须是 UUID`)
  return value
}

export function buildMulticaIssuePayload(event, { projectId } = {}) {
  const issue = event?.issue
  if (!issue?.number || !issue?.title) throw new Error('事件中缺少 Issue 信息')

  const repo = event.repository?.full_name || ''
  const author = issue.user?.full_name || issue.user?.login || 'unknown'
  const body = String(issue.body || '').replace(/\r\n/g, '\n').trim()
  const prefix = repo ? `[${repo}#${issue.number}]` : `[#${issue.number}]`

  const description = [
    `来自仓库 Issue：[${repo ? `${repo}#${issue.number}` : `#${issue.number}`}](${issue.html_url})`,
    `提交人：${author}`,
    '',
    body ? '## 原文\n\n' + body : '（原 Issue 没有填写描述）',
  ].join('\n')

  return {
    title: Array.from(`${prefix} ${issue.title}`).slice(0, TITLE_MAX_LENGTH).join(''),
    description,
    ...(projectId ? { project_id: projectId } : {}),
  }
}

export async function createMulticaIssue({ serverUrl, token, workspaceId, projectId = '', event, fetchImpl = fetch }) {
  const response = await fetchImpl(`${validateMulticaServerUrl(serverUrl)}/api/issues`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${token}`,
      'x-workspace-id': validateUuid('MULTICA_WORKSPACE_ID', workspaceId),
    },
    body: JSON.stringify(buildMulticaIssuePayload(event, {
      projectId: projectId ? validateUuid('MULTICA_PROJECT_ID', projectId) : undefined,
    })),
    signal: AbortSignal.timeout(15_000),
  })
  if (!response.ok) {
    const detail = await response.text().catch(() => '')
    throw new Error(`Multica 新建 Issue 失败：HTTP ${response.status}${detail ? ` ${detail.slice(0, 200)}` : ''}`)
  }
  return response.json()
}

async function main() {
  const required = ['MULTICA_SERVER_URL', 'MULTICA_TOKEN', 'MULTICA_WORKSPACE_ID', 'GITHUB_EVENT_PATH']
  const missing = required.filter((name) => !process.env[name])
  if (missing.length) throw new Error(`缺少环境变量 ${missing.join('、')}`)

  const event = JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'))
  const created = await createMulticaIssue({
    serverUrl: process.env.MULTICA_SERVER_URL,
    token: process.env.MULTICA_TOKEN,
    workspaceId: process.env.MULTICA_WORKSPACE_ID,
    projectId: process.env.MULTICA_PROJECT_ID,
    event,
  })
  console.log(`Issue #${event.issue.number} 已同步到 Multica：${created.identifier || created.id}`)
}

const isEntrypoint = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isEntrypoint) await main()
