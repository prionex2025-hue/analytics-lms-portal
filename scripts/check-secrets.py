#!/usr/bin/env python3
"""Scan Git objects without printing content, match text, or commit messages."""
import argparse
import re
import subprocess
from pathlib import Path

def git(*args):
    return subprocess.check_output(["git", *args])

def risks(path, data):
    name = Path(path).name.lower()
    if (name.startswith(".env") and not name.endswith((".example", ".sample"))) or re.fullmatch(
        r"cred(?:s|entails|entials)?(?:[.-].*)?|student_accounts.*\.json|.*\.(?:key|p12|pfx|bson|dump|xlsx|xls|csv)", name):
        yield "restricted-file"
    if b"\0" in data[:4096]:
        return
    patterns = {
        "key": rb"-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----",
        "provider": rb"(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{70,}|AKIA[A-Z0-9]{16}|sk_live_[a-zA-Z0-9]{20,})",
        "connection": rb"(?:mongodb(?:\+srv)?|rediss?)://[\w.-]+:[^\s$@/<>{}]{12,}@",
        "account-list": rb"(?im)^.{0,80}email.{0,80}(?:enrol|student.?id).{0,80}password\s*$",
        "secret-setting": rb"(?im)^(?:JWT_\w+_SECRET|RESEND_API_KEY|METRICS_TOKEN|\w+_PASSWORD)[ \t]*=[ \t]*[\"']?[^\s\"'$]{16,}[\"']?[ \t]*$",
    }
    for label, pattern in patterns.items():
        if re.search(pattern, data):
            yield label

def objects(history):
    if history:
        lines = git("rev-list", "--objects", "--all", "--reflog").splitlines()
        for line in lines:
            sha, _, path = line.partition(b" ")
            if path:
                yield sha, path.decode(errors="replace")
    else:
        for path in git("diff", "--cached", "--diff-filter=ACMRT", "--name-only", "-z").split(b"\0"):
            if path:
                yield b":" + path, path.decode(errors="replace")

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--history", action="store_true")
    parser.add_argument("--tree", action="store_true")
    parser.add_argument("--worktree", action="store_true")
    args = parser.parse_args()
    entries = objects(args.history)
    if args.tree:
        entries = ((b":" + p, p.decode(errors="replace")) for p in git("ls-files", "-z").split(b"\0") if p)
    proc = subprocess.Popen(["git", "cat-file", "--batch", "-z"], stdin=subprocess.PIPE, stdout=subprocess.PIPE)
    found, scanned = set(), 0
    if args.worktree:
        entries = ()
        for raw in git("ls-files", "-co", "--exclude-standard", "-z").split(b"\0"):
            if not raw:
                continue
            path = Path(raw.decode(errors="surrogateescape"))
            if path.is_file() and not path.is_symlink():
                scanned += 1
                for label in risks(path, path.read_bytes()):
                    found.add((str(path), label))
    for sha, path in entries:
        proc.stdin.write(sha + b"\0")
        proc.stdin.flush()
        _, kind, size = proc.stdout.readline().split()
        data = proc.stdout.read(int(size))
        assert proc.stdout.read(1) == b"\n"
        if kind == b"blob":
            scanned += 1
            for label in risks(path, data):
                found.add((path, label))
    proc.stdin.close()
    if proc.wait():
        raise SystemExit("Git object scan failed")
    for path, label in sorted(found):
        print(label, ascii(path))
    print("Scanned", scanned, "blobs. Flagged", len(found), "path/rule pairs.")
    return int(bool(found))

if __name__ == "__main__":
    raise SystemExit(main())
