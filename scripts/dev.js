#!/usr/bin/env node
// 本地开发：临时切到 Web 测试模式并启动 vue-cli-service serve，退出时自动还原。
// 还原采用反向字符串替换，开发期间对这些文件的其他修改会保留。

const fs = require('fs')
const path = require('path')
const { spawn } = require('child_process')

const root = path.resolve(__dirname, '..')
const marker = path.join(root, 'node_modules', '.cache', 'savetabs-dev-mode')

const ENV_PROD = "// 区分环境（未来要改为 npm 界面设置）\n/*\nimport './plugins/tool-test.js'"
const ENV_DEV = "// 区分环境（未来要改为 npm 界面设置）\n//*\nimport './plugins/tool-test.js'"

const patches = [
  { file: 'src/main.js', prod: ENV_PROD, dev: ENV_DEV },
  { file: 'src/options.js', prod: ENV_PROD, dev: ENV_DEV },
  {
    file: 'vue.config.js',
    prod: 'configureWebpack: {\n    //*\n    output: {',
    dev: 'configureWebpack: {\n    /*\n    output: {',
  },
]

function swap(from, to) {
  for (const p of patches) {
    const file = path.join(root, p.file)
    const src = fs.readFileSync(file, 'utf8')
    if (src.includes(p[to])) continue // 已是目标状态
    if (!src.includes(p[from])) {
      throw new Error(`${p.file} 中找不到预期代码片段，请手动检查`)
    }
    fs.writeFileSync(file, src.replace(p[from], p[to]))
  }
}

let restored = false
function restore() {
  if (restored) return
  restored = true
  try {
    swap('dev', 'prod')
    fs.rmSync(marker, { force: true })
    console.log('\n[dev] 已还原为扩展模式代码')
  } catch (e) {
    console.error('\n[dev] 还原失败：' + e.message)
  }
}

// 上次异常退出（如 kill -9）留下的开发模式，先还原
if (fs.existsSync(marker)) {
  console.log('[dev] 检测到上次未正常还原，先还原')
  swap('dev', 'prod')
}

swap('prod', 'dev')
fs.mkdirSync(path.dirname(marker), { recursive: true })
fs.writeFileSync(marker, String(process.pid))
console.log('[dev] 已切换为 Web 测试模式（tool-test.js）')

// Node 17+ 与 webpack 4 的 OpenSSL 不兼容
const env = { ...process.env }
if (parseInt(process.versions.node, 10) >= 17 && !/openssl-legacy-provider/.test(env.NODE_OPTIONS || '')) {
  env.NODE_OPTIONS = `${env.NODE_OPTIONS || ''} --openssl-legacy-provider`.trim()
}

const cli = require.resolve('@vue/cli-service/bin/vue-cli-service.js', { paths: [root] })
const child = spawn(process.execPath, [cli, 'serve', ...process.argv.slice(2)], {
  cwd: root,
  env,
  stdio: 'inherit',
})

// Ctrl+C 时终端会同时把信号发给子进程，这里等子进程退出后再还原
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(sig, () => {
    if (child.exitCode === null) child.kill(sig)
  })
}

child.on('exit', (code, signal) => {
  restore()
  process.exit(code ?? (signal ? 0 : 1))
})

process.on('exit', restore)
