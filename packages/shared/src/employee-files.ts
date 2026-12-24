/** Files that an employee keeps between one person's private tasks. */

/** The folder inside a task's workspace. Shiba fills it at the start and saves it at the end. */
export const EMPLOYEE_FILES_DIR = "employee-files";

export interface EmployeeFileInfo {
  /** Relative to the folder, for example `reports/march.csv`. */
  path: string;
  bytes: number;
}

export interface EmployeeFileList {
  files: EmployeeFileInfo[];
  updatedAt: number | null;
}
