interface NativeFileLockFailure { code?: number }

// Only use this classification for a failed nonblocking SDK File.tryLock.
// The SDK documents would-block; API26 also returns try-again for an actual
// separate-process advisory-lock conflict. Neither is an open/read/close policy.
export class FileLockErrors {
  private static readonly tryAgainCode: number = 13900010;
  private static readonly wouldBlockCode: number = 13900034;

  static busy(error: Error): boolean {
    if (!error || typeof error !== 'object') { return false; }
    const code = (error as NativeFileLockFailure).code;
    return code === FileLockErrors.tryAgainCode || code === FileLockErrors.wouldBlockCode;
  }
}
