/** Chromium's File System Access API, which TypeScript's DOM types leave out (WICG, not a standard yet). */
interface FileSystemHandlePermissionDescriptor {
  mode?: "read" | "readwrite";
}

interface FileSystemHandle {
  queryPermission(descriptor?: FileSystemHandlePermissionDescriptor): Promise<PermissionState>;
  requestPermission(descriptor?: FileSystemHandlePermissionDescriptor): Promise<PermissionState>;
}

interface FileSystemFileHandle {
  /** Renames within its folder (Chrome 111+ for files the user picked). */
  move?(name: string): Promise<void>;
}

interface DataTransferItem {
  getAsFileSystemHandle(): Promise<FileSystemHandle | null>;
}

interface Window {
  showDirectoryPicker(options?: { id?: string; mode?: "read" | "readwrite"; startIn?: string }): Promise<FileSystemDirectoryHandle>;
}

interface ImportMeta {
  readonly env: { readonly DEV: boolean; readonly BASE_URL: string };
}
