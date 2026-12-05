import { describe, expect, it } from 'vitest'
import * as backend from '../../backend'
import { installFakeBackend } from './fakeBackend'

describe('installFakeBackend', () => {
  it('reads what was written and returns the mtime it reports afterwards', async () => {
    const fake = installFakeBackend()

    const written = await backend.writeFile('/tmp/a.md', '# A')

    expect(fake.files.get('/tmp/a.md')).toBe('# A')
    await expect(backend.readFile('/tmp/a.md', 100)).resolves.toBe('# A')
    await expect(backend.getFileModifiedTime('/tmp/a.md')).resolves.toBe(written)
    expect(fake.calls('write_file')).toEqual([{ path: '/tmp/a.md', content: '# A' }])
  })

  it('refuses a missing file and one over the limit with the messages Rust gives', async () => {
    installFakeBackend({ files: { '/tmp/big.csv': 'x'.repeat(2 * 1024 * 1024) } })

    await expect(backend.readFile('/tmp/none.md', 100)).rejects.toBe(
      "File '/tmp/none.md' does not exist",
    )
    await expect(backend.getFileModifiedTime('/tmp/none.md')).rejects.toBe(
      "File '/tmp/none.md' does not exist",
    )
    await expect(backend.readFile('/tmp/big.csv', 1024 * 1024)).rejects.toBe(
      "'big.csv' is too large to open (2.0 MB; Leaf opens text files up to 1.0 MB).",
    )
  })

  it('moves the mtime on every write and on an external change', async () => {
    const fake = installFakeBackend({ files: { '/tmp/a.md': 'one' } })
    const first = fake.modifiedTime('/tmp/a.md')

    const second = await backend.writeFile('/tmp/a.md', 'two')
    fake.changeOnDisk('/tmp/a.md', 'three')

    expect(second).not.toBe(first)
    await expect(backend.getFileModifiedTime('/tmp/a.md')).resolves.not.toBe(second)
    await expect(backend.readFile('/tmp/a.md', 100)).resolves.toBe('three')

    fake.changeOnDisk('/tmp/a.md')
    await expect(backend.getFileModifiedTime('/tmp/a.md')).rejects.toMatch('does not exist')
  })

  it('sets an older mtime when asked, and holds a call until released', async () => {
    const fake = installFakeBackend({ files: { '/tmp/a.md': 'one' } })

    fake.changeOnDisk('/tmp/a.md', 'restored', 5)
    await expect(backend.getFileModifiedTime('/tmp/a.md')).resolves.toBe(5)

    const finishWrite = fake.hold('write_file')
    const writing = backend.writeFile('/tmp/a.md', 'two')
    await Promise.resolve()
    expect(fake.calls('write_file')).toHaveLength(1)
    expect(fake.files.get('/tmp/a.md')).toBe('restored')

    finishWrite()
    await writing
    expect(fake.files.get('/tmp/a.md')).toBe('two')
  })

  it('lists a directory and resolves paths from the file map', async () => {
    installFakeBackend({ files: { '/p/b.md': '', '/p/a.md': '', '/p/docs/c.md': '' } })

    await expect(backend.readDirectoryShallow('/p')).resolves.toEqual([
      { name: 'docs', path: '/p/docs', is_dir: true },
      { name: 'a.md', path: '/p/a.md', is_dir: false },
      { name: 'b.md', path: '/p/b.md', is_dir: false },
    ])
    await expect(backend.readDirectoryShallow('/nowhere')).rejects.toBe(
      "Path '/nowhere' does not exist",
    )
    await expect(backend.resolveFilePath('docs/c.md', '/p')).resolves.toEqual({
      canonical_path: '/p/docs/c.md',
      exists: true,
      is_file: true,
    })
    await expect(backend.resolveFilePath('/p/docs')).resolves.toMatchObject({
      exists: true,
      is_file: false,
    })
    await expect(backend.resolveFilePath('/p/x.md')).resolves.toMatchObject({ exists: false })
  })

  it('keeps the session string', async () => {
    const fake = installFakeBackend()
    await expect(backend.loadSessionState()).resolves.toBeNull()

    await backend.saveSessionState('{"version":1}')

    expect(fake.session).toBe('{"version":1}')
    await expect(backend.loadSessionState()).resolves.toBe('{"version":1}')
  })

  it('fails or answers a command on request, and allows a one-off on the mock', async () => {
    const fake = installFakeBackend()
    await expect(backend.openFileDialog()).resolves.toBeNull()

    fake.fail('write_file', 'disk full')
    fake.respond('open_file_dialog', '/tmp/a.md')
    fake.respond('find_instruction_files', ({ projectPath }: { projectPath: string }) => [
      `${projectPath}/CLAUDE.md`,
    ])
    fake.invoke.mockResolvedValueOnce(['/tmp/once.md'])

    await expect(backend.getPendingOpenFiles()).resolves.toEqual(['/tmp/once.md'])
    await expect(backend.getPendingOpenFiles()).resolves.toEqual([])
    await expect(backend.writeFile('/tmp/a.md', 'x')).rejects.toBe('disk full')
    await expect(backend.openFileDialog()).resolves.toBe('/tmp/a.md')
    await expect(backend.findInstructionFiles('/p')).resolves.toEqual(['/p/CLAUDE.md'])
  })

  it('rejects a command it does not know', async () => {
    const fake = installFakeBackend()

    await expect(fake.invoke('raed_file')).rejects.toThrow("unknown command 'raed_file'")
  })
})
