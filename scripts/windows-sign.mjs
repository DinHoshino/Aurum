// electron-builder hook for the explicit Windows signed build. Only use
// SignTool and the current-user certificate selected by signed-build.ps1.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { basename, isAbsolute } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

// NSIS stages the same helper separately for Portable and Setup. Reuse its
// exact signed bytes within this build so a second timestamp cannot change
// the payload. A different input or signing identity always requires signing.
const signedHelpers = new Map()

export async function sign(task) {
  const tool = process.env.SIGNTOOL_PATH
  const cert = task.cscInfo
  if (!tool || !isAbsolute(tool) || !cert || cert.isLocalMachineStore ||
      cert.store !== 'My' || cert.thumbprint !== task.options.signtoolOptions.certificateSha1 ||
      task.hash !== 'sha256' || task.isNest) {
    throw new Error('Expected the selected Windows signing identity and SHA-256')
  }
  const args = task.computeSignToolArgs(true)
  const at = args.indexOf('/tr')
  if (at < 0 || !args.includes('/td')) throw new Error('Missing RFC 3161 timestamp options')
  const name = basename(task.path)
  const key = name === 'elevate.exe'
    ? cert.thumbprint + ':' + createHash('sha256').update(readFileSync(task.path)).digest('hex')
    : null
  if (key && signedHelpers.has(key)) {
    writeFileSync(task.path, signedHelpers.get(key))
    console.log('Reused identical signed helper', name)
    return
  }
  const primary = args[at + 1]
  const servers = [primary, 'http://timestamp.digicert.com', primary]
  for (const [index, server] of servers.entries()) {
    args[at + 1] = server
    const result = spawnSync(tool, args, { windowsHide: true, encoding: 'utf8', timeout: 90000 })
    if (result.error) throw result.error
    if (result.status === 0) {
      if (key) signedHelpers.set(key, readFileSync(task.path))
      console.log('Signed', name, 'with timestamp from', new URL(server).hostname)
      return
    }
    const output = result.stdout + '\n' + result.stderr
    if (!/timestamp server|time stamp server/i.test(output) || index === servers.length - 1) {
      throw new Error('SignTool failed for ' + name + ': ' + result.stderr.trim().slice(0, 500))
    }
    console.warn('Timestamp unavailable for', name, 'at', new URL(server).hostname, '— retrying')
    await delay(1200)
  }
}
