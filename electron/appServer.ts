import { spawn } from 'node:child_process'
import { dirname, join } from 'node:path'
import { createInterface } from 'node:readline'

// Use the project's pinned CLI, regardless of older installations on PATH.
// Launch the executable directly so disconnecting stops the native process.
function executable() {
  const arch = process.arch === 'arm64' ? 'aarch64' : 'x86_64'
  const pkg = require.resolve('@openai/codex-win32-' + process.arch + '/package.json')
  return join(dirname(pkg), 'vendor', arch + '-pc-windows-msvc/bin/codex.exe')
}

type Pending = { resolve: (result: any) => void; reject: (reason: Error) => void }

// JSON lines over private pipes. No listening socket or access to the CLI's token files.
export class AppServer {
  private child
  private nextId = 0
  private pending = new Map<number, Pending>()
  private closed = false
  onEvent?: (method: string, params: any, id?: number) => void
  onClose?: (error: Error) => void

  constructor(cwd: string, disabled: string[] = [], mode = 'chat') {
    const config = [
      'model_provider="openai"', 'features.shell_tool=false',
      mode === 'chat' || mode === 'overlay' ? 'web_search="cached"' : 'web_search="disabled"',
      'features.image_generation=' + (mode === 'generate'),
      'features.apps=false', 'features.plugins=false', 'features.hooks=false',
      'features.multi_agent=false', 'features.memories=false', 'features.tool_suggest=false',
      ...disabled.map(name => 'mcp_servers.' + name + '.enabled=false'),
    ]
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
      !/^(OPENAI|AZURE|ANTHROPIC|ACCESS_TOKEN|ELECTRON|CODEX_)/i.test(key) || key === 'CODEX_HOME'))
    const args = ['app-server', '--stdio', ...config.flatMap(value => ['-c', value])]
    this.child = spawn(executable(), args, { cwd, env, windowsHide: true })
    this.child.stderr.resume()
    this.child.on('error', error => this.close(error))
    this.child.on('exit', () => this.close())
    this.child.stdin.on('error', () => this.close())
    createInterface({ input: this.child.stdout }).on('line', line => {
      if (this.closed) return
      try {
        const { method, params, id, result, error } = JSON.parse(line)
        if (method) {
          if (id != null && method !== 'item/tool/call') {
            this.write({ id, error: { code: -32601, message: 'Unavailable in secondfilmlab' } })
          } else this.onEvent?.(method, params, id)
          return
        }
        const request = this.pending.get(id)
        this.pending.delete(id)
        if (error) request?.reject(new Error(error.message))
        else request?.resolve(result)
      } catch {
        this.close(new Error('Invalid Codex app-server response. Check the installed CLI version.'))
      }
    })
  }

  write(message: object) {
    if (!this.closed) this.child.stdin.write(JSON.stringify(message) + '\n')
  }

  request(method: string, params: object = {}): Promise<any> {
    return new Promise((resolve, reject) => {
      if (this.closed) return reject(new Error('Codex disconnected. Reconnect to continue.'))
      const id = ++this.nextId
      const timer = setTimeout(() => this.close(new Error('Codex timed out on ' + method)), 45000)
      this.pending.set(id, {
        resolve: value => { clearTimeout(timer); resolve(value) },
        reject: error => { clearTimeout(timer); reject(error) },
      })
      this.write({ method, id, params })
    })
  }

  async initialize() {
    await this.request('initialize', {
      clientInfo: { name: 'secondfilmlab', title: 'secondfilmlab', version: '0.1.0' },
      capabilities: { experimentalApi: true },
    })
    this.write({ method: 'initialized' })
    const { config } = await this.request('config/read')
    if (config.model_provider !== 'openai') throw new Error('Only the OpenAI ChatGPT provider is supported.')
    const enabled = Object.entries(config.mcp_servers ?? {}).filter(([, server]) =>
      (server as { enabled?: boolean }).enabled !== false).map(([name]) => name)
    if (enabled.some(name => !/^[\w-]+$/.test(name))) throw new Error('Cannot isolate configured MCP servers.')
    return enabled
  }

  close(error = new Error('Codex disconnected. Reconnect to continue.')) {
    if (this.closed) return
    this.closed = true
    for (const pending of this.pending.values()) pending.reject(error)
    this.pending.clear()
    this.onClose?.(error)
    this.child.stdin.end()
    setTimeout(() => {
      if (this.child.exitCode === null) this.child.kill()
    }, 1500).unref()
  }
}
