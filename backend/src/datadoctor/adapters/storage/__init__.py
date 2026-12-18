"""Storage adapter interface and local private filesystem implementation."""

from __future__ import annotations

import hashlib
import os
import tempfile
from dataclasses import dataclass
from pathlib import Path
from typing import Protocol


@dataclass(frozen=True)
class StoredObject:
    key: str
    sha256: str
    size_bytes: int


class StorageAdapter(Protocol):
    def put(self, key: str, data: bytes) -> StoredObject: ...
    def get(self, key: str) -> bytes: ...
    def verify(self, key: str, expected_sha256: str) -> bool: ...
    def delete(self, key: str) -> None: ...
    def exists(self, key: str) -> bool: ...


class LocalFilesystemStorage:
    """Private filesystem-backed object store matching the S3-compatible interface.

    All keys are validated to stay strictly inside `root` (no path traversal).
    Writes are atomic via temp file + os.replace in the destination directory.
    """

    def __init__(self, root: Path) -> None:
        self.root = root.resolve()
        self.root.mkdir(parents=True, exist_ok=True)

    def _resolve(self, key: str) -> Path:
        if not key or key.startswith("/") or key.startswith("\\") or ".." in Path(key).parts:
            raise ValueError(f"Unsafe storage key: {key!r}")
        target = (self.root / key).resolve()
        if target != self.root and self.root not in target.parents:
            raise ValueError(f"Storage key escapes root: {key!r}")
        return target

    def put(self, key: str, data: bytes) -> StoredObject:
        target = self._resolve(key)
        target.parent.mkdir(parents=True, exist_ok=True)
        digest = hashlib.sha256(data).hexdigest()
        fd, tmp_name = tempfile.mkstemp(dir=str(target.parent), prefix=".tmp-")
        try:
            with os.fdopen(fd, "wb") as f:
                f.write(data)
            os.replace(tmp_name, target)
        except Exception:
            if os.path.exists(tmp_name):
                os.unlink(tmp_name)
            raise
        return StoredObject(key=key, sha256=digest, size_bytes=len(data))

    def get(self, key: str) -> bytes:
        target = self._resolve(key)
        if not target.is_file():
            raise FileNotFoundError(f"Artifact object not found: {key}")
        return target.read_bytes()

    def verify(self, key: str, expected_sha256: str) -> bool:
        try:
            data = self.get(key)
        except FileNotFoundError:
            return False
        return hashlib.sha256(data).hexdigest() == expected_sha256

    def delete(self, key: str) -> None:
        target = self._resolve(key)
        if target.is_file():
            target.unlink()

    def exists(self, key: str) -> bool:
        return self._resolve(key).is_file()


def artifact_key(workspace_id: str, dataset_id: str, artifact_id: str, filename: str) -> str:
    """Build an internal storage key; user filenames are never used as paths."""
    safe_name = Path(filename).name
    return f"workspaces/{workspace_id}/datasets/{dataset_id}/artifacts/{artifact_id}/{safe_name}"
