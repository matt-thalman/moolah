/** Types shared by the server and the UI. */

export interface BackupInfo {
  name: string;
  size: number;
  createdAt: string;
}

export interface AppStatus {
  mode: 'real' | 'development';
  dataFolder: string;
  backupFolder: string;
  recoveryKeySaved: boolean;
  /** `unknown` when the operating system would not say. */
  diskEncryption: 'on' | 'off' | 'unknown';
  backups: BackupInfo[];
}
