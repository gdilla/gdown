/**
 * The Rust backend, one function per Tauri command.
 *
 * This is the only production file that imports `invoke`. Each function owns
 * its command name, argument keys and return type; they mirror the command
 * signatures in `src-tauri/src/commands/*.rs` and `src-tauri/src/lib.rs`
 * (Tauri maps Rust `snake_case` parameters to `camelCase` keys; struct fields
 * keep their Rust names). `src/__tests__/backend.test.ts` checks every command
 * named here is registered in Rust.
 *
 * A failed command rejects with the Rust `Err(String)` as a plain string.
 */
import { invoke } from '@tauri-apps/api/core'
import type { ExportConfig, ExportFormat } from './types/export'
import type { FileNode } from './types/filetree'

export type { ExportConfig, ExportFormat, FileNode }

/** The message to show for a failed command (a string) or any other thrown value. */
export function errorMessage(err: unknown): string {
  return typeof err === 'string' ? err : err instanceof Error ? err.message : String(err)
}

// ─── Files ───

/** Rust `ResolveResult` (fs.rs). */
export interface ResolveResult {
  canonical_path: string
  exists: boolean
  is_file: boolean
}

/** Read a UTF-8 text file. A file over `maxBytes` is refused with a message for the user. */
export function readFile(path: string, maxBytes: number): Promise<string> {
  return invoke<string>('read_file', { path, maxBytes })
}

/** Write a file atomically. Resolves to its new modified time, in milliseconds since the epoch. */
export function writeFile(path: string, content: string): Promise<number> {
  return invoke<number>('write_file', { path, content })
}

/** A file's modified time, in milliseconds since the epoch. */
export function getFileModifiedTime(path: string): Promise<number> {
  return invoke<number>('get_file_modified_time', { path })
}

/** The immediate children of a directory. */
export function readDirectoryShallow(path: string): Promise<FileNode[]> {
  return invoke<FileNode[]>('read_directory_shallow', { path })
}

/** Expand `~` and resolve a relative path against `baseDir` (home when omitted). */
export function resolveFilePath(path: string, baseDir?: string): Promise<ResolveResult> {
  return invoke<ResolveResult>('resolve_file_path', { path, baseDir })
}

/** Copy an image on disk into the document's assets folder. Resolves to its path relative to the document. */
export function copyImageToAssets(imagePath: string, documentPath: string): Promise<string> {
  return invoke<string>('copy_image_to_assets', { imagePath, documentPath })
}

/** Save image bytes into the document's assets folder. Resolves to its path relative to the document. */
export function writeImageToAssets(
  imageBytes: number[],
  documentPath: string,
  fileName: string,
): Promise<string> {
  return invoke<string>('write_image_to_assets', { imageBytes, fileName, documentPath })
}

// ─── Native dialogs (resolve to null when cancelled) ───

export function openFolderDialog(): Promise<string | null> {
  return invoke<string | null>('open_folder_dialog')
}

export function openFileDialog(): Promise<string | null> {
  return invoke<string | null>('open_file_dialog')
}

/** `format: 'html'` offers HTML file types; otherwise Markdown. */
export function saveFileDialog(defaultName: string, format?: 'html'): Promise<string | null> {
  return invoke<string | null>('save_file_dialog', { defaultName, format })
}

// ─── App lifecycle ───

/** Files the app was asked to open before the frontend was ready. Each call drains the list. */
export function getPendingOpenFiles(): Promise<string[]> {
  return invoke<string[]>('get_pending_open_files')
}

/** Let the pending quit go ahead. */
export function allowExit(): Promise<void> {
  return invoke<void>('allow_exit')
}

/** Abandon the pending quit. */
export function cancelExit(): Promise<void> {
  return invoke<void>('cancel_exit')
}

// ─── Session ───

/** Persist the session, already serialised to JSON. */
export function saveSessionState(state: string): Promise<void> {
  return invoke<void>('save_session_state', { state })
}

/** The saved session JSON, or null when there is none. */
export function loadSessionState(): Promise<string | null> {
  return invoke<string | null>('load_session_state')
}

// ─── Export (Pandoc) ───

/** Rust `PandocInfo` (export.rs). */
export interface PandocInfo {
  path: string
  version: string
  /** The LaTeX engine PDF export uses, when it is installed; null when it is not. */
  pdf_engine: string | null
}

/** One entry of `get_export_formats`. */
export interface ExportFormatInfo {
  id: string
  label: string
  extension: string
}

/** Rust `ExportResult` (export.rs). */
export interface ExportResult {
  success: boolean
  output_path: string
  message: string
}

/** Rejects with an install hint when Pandoc is not found. */
export function checkPandoc(): Promise<PandocInfo> {
  return invoke<PandocInfo>('check_pandoc')
}

export function getExportFormats(): Promise<ExportFormatInfo[]> {
  return invoke<ExportFormatInfo[]>('get_export_formats')
}

/** The backend's default Pandoc configuration for a format. */
export function getExportConfig(format: ExportFormat): Promise<ExportConfig> {
  return invoke<ExportConfig>('get_export_config', { format })
}

export function exportDocument(request: {
  markdown: string
  outputPath: string
  format: ExportFormat
  title: string | null
  /** Directory that relative image paths resolve against. */
  resourcePath: string | null
  config: ExportConfig | null
}): Promise<ExportResult> {
  return invoke<ExportResult>('export_document', request)
}

/** Save dialog filtered to the format's extension; null when cancelled. */
export function exportSaveDialog(
  format: ExportFormat,
  defaultName: string,
): Promise<string | null> {
  return invoke<string | null>('export_save_dialog', { format, defaultName })
}

/** Whether the webview can open the print sheet (macOS 11 or later). */
export function printSupported(): Promise<boolean> {
  return invoke<boolean>('print_supported')
}

// ─── AI files ───

/** Rust `FileInfo` (ai_files.rs). */
export interface FileInfo {
  name: string
  path: string
  /** SECONDS since the epoch — not milliseconds like `getFileModifiedTime`. */
  modified_at: number
}

/** The `~/.claude/projects/…` directory for a project, or null when there is none. */
export function findClaudeProjectDir(projectPath: string): Promise<string | null> {
  return invoke<string | null>('find_claude_project_dir', { projectPath })
}

/** Paths of CLAUDE.md / AGENTS.md files in the project tree, plus the global one. */
export function findInstructionFiles(projectPath: string): Promise<string[]> {
  return invoke<string[]>('find_instruction_files', { projectPath })
}

/** Files directly inside a directory, newest first; empty when it does not exist. */
export function listFilesWithMtime(dirPath: string): Promise<FileInfo[]> {
  return invoke<FileInfo[]>('list_files_with_mtime', { dirPath })
}
