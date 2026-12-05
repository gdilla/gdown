import { vi } from 'vitest'
import { invoke } from '@tauri-apps/api/core'
import type { FileNode, ResolveResult } from '../../backend'

type Args = Record<string, unknown>
type Handler = (args: Args) => unknown

const megabytes = (bytes: number) => `${(bytes / (1024 * 1024)).toFixed(1)} MB`
const baseName = (path: string) => path.split('/').pop() ?? path

/**
 * Stand in for the Rust backend in a test: an in-memory disk, session and
 * clock behind the mocked `invoke`, so a test does not depend on call order.
 *
 *   const backend = installFakeBackend({ files: { '/tmp/a.md': '# A' } })
 *   backend.files.get('/tmp/a.md')            // what is on disk now
 *   backend.changeOnDisk('/tmp/a.md', '# B')  // an external edit (new mtime)
 *   backend.fail('write_file', 'disk full')   // rejects with that string
 *   backend.respond('open_file_dialog', '/tmp/a.md')
 *   backend.calls('write_file')               // argument objects, in order
 *   const finish = backend.hold('write_file') // next write waits for finish()
 *
 * Dialogs resolve to null (cancelled) and the export / AI-file commands to
 * plain defaults until `respond` says otherwise. A command the fake does not
 * know rejects, so a mistyped name fails the test. `backend.invoke` is the
 * mock itself, for `toHaveBeenCalledWith` or a one-off `mockResolvedValueOnce`.
 */
export function installFakeBackend(options: { files?: Record<string, string> } = {}) {
  const files = new Map<string, string>()
  const modifiedTimes = new Map<string, number>()
  let clock = 1000
  let session: string | null = null

  function store(path: string, content: string, modifiedTime = ++clock): number {
    files.set(path, content)
    modifiedTimes.set(path, modifiedTime)
    return modifiedTime
  }
  for (const [path, content] of Object.entries(options.files ?? {})) store(path, content)

  const isDirectory = (path: string) =>
    [...files.keys()].some((file) => file.startsWith(path.replace(/\/$/, '') + '/'))

  function fileOrThrow(path: string): string {
    const content = files.get(path)
    if (content === undefined) throw `File '${path}' does not exist`
    return content
  }

  const handlers: Record<string, Handler> = {
    read_file: ({ path, maxBytes }) => {
      const content = fileOrThrow(path as string)
      const size = new TextEncoder().encode(content).length
      if (size > (maxBytes as number)) {
        throw `'${baseName(path as string)}' is too large to open (${megabytes(size)}; Leaf opens text files up to ${megabytes(maxBytes as number)}).`
      }
      return content
    },
    write_file: ({ path, content }) => store(path as string, content as string),
    get_file_modified_time: ({ path }) => {
      fileOrThrow(path as string)
      return modifiedTimes.get(path as string)
    },
    read_directory_shallow: ({ path }) => {
      const root = (path as string).replace(/\/$/, '')
      if (!isDirectory(root)) throw `Path '${root}' does not exist`
      const children = new Map<string, FileNode>()
      for (const file of files.keys()) {
        if (!file.startsWith(root + '/')) continue
        const [name = '', ...deeper] = file.slice(root.length + 1).split('/')
        children.set(name, { name, path: `${root}/${name}`, is_dir: deeper.length > 0 })
      }
      // Directories first, then by name, like the real listing.
      return [...children.values()].sort(
        (a, b) => Number(b.is_dir) - Number(a.is_dir) || a.name.localeCompare(b.name),
      )
    },
    resolve_file_path: ({ path, baseDir }): ResolveResult => {
      const resolved = (path as string).startsWith('/')
        ? (path as string)
        : `${(baseDir as string | undefined) ?? '/home'}/${path as string}`
      const isFile = files.has(resolved)
      return { canonical_path: resolved, exists: isFile || isDirectory(resolved), is_file: isFile }
    },
    copy_image_to_assets: ({ imagePath }) => `assets/${baseName(imagePath as string)}`,
    write_image_to_assets: ({ fileName }) => `assets/${fileName as string}`,

    save_session_state: ({ state }) => {
      session = state as string
    },
    load_session_state: () => session,

    open_folder_dialog: () => null,
    open_file_dialog: () => null,
    save_file_dialog: () => null,
    export_save_dialog: () => null,

    get_pending_open_files: () => [],
    allow_exit: () => undefined,
    cancel_exit: () => undefined,

    check_pandoc: () => ({ path: '/usr/bin/pandoc', version: '3.7', pdf_engine: null }),
    get_export_formats: () => [],
    get_export_config: ({ format }) => ({ format, extra_args: [] }),
    export_document: ({ outputPath }) => ({
      success: true,
      output_path: outputPath,
      message: 'Exported',
    }),
    print_supported: () => true,

    find_claude_project_dir: () => null,
    find_instruction_files: () => [],
    list_files_with_mtime: () => [],
  }

  const mock = vi.mocked(invoke)
  mock.mockReset()
  mock.mockImplementation(async (command, args) => {
    const handler = handlers[command]
    if (!handler) throw new Error(`fakeBackend: unknown command '${command}'`)
    return handler((args ?? {}) as Args) as never
  })

  return {
    /** The mocked `invoke`. */
    invoke: mock,
    /** Path → content of every file on the fake disk. */
    files,
    /** The saved session JSON, or null. */
    get session() {
      return session
    },
    set session(value: string | null) {
      session = value
    },
    /** A file's current modified time (milliseconds, as `get_file_modified_time` gives it). */
    modifiedTime: (path: string) => modifiedTimes.get(path),
    /**
     * Another program wrote (content given) or removed (content omitted) the
     * file. The mtime moves forward unless one is given (a restore can set an older one).
     */
    changeOnDisk(path: string, content?: string, modifiedTime?: number) {
      if (content === undefined) {
        files.delete(path)
        modifiedTimes.delete(path)
      } else {
        store(path, content, modifiedTime)
      }
    },
    /**
     * Keep the next call of `command` pending until the returned function is
     * called; it then runs as usual.
     */
    hold(command: string): () => void {
      const run = handlers[command]
      if (!run) throw new Error(`fakeBackend: unknown command '${command}'`)
      let release!: () => void
      const released = new Promise<void>((resolve) => {
        release = resolve
      })
      handlers[command] = async (args) => {
        handlers[command] = run
        await released
        return run(args)
      }
      return release
    },
    /** Make every call of `command` reject with `message`, as a Rust `Err(String)` does. */
    fail(command: string, message: string) {
      handlers[command] = () => {
        throw message
      }
    },
    /** Answer `command` with a value, or with a function of its arguments (it may return a promise). */
    respond(command: string, result: unknown) {
      handlers[command] = typeof result === 'function' ? (result as Handler) : () => result
    },
    /** The argument object of each call of `command`, in order. */
    calls: (command: string) =>
      mock.mock.calls.filter(([name]) => name === command).map(([, args]) => (args ?? {}) as Args),
  }
}
