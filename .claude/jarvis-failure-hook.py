"""Relay a Claude StopFailure from its cloud clone over the job's temporary Git branch."""

import base64
import json
import os
import re
import subprocess
import sys


PREFIX = "jarvis-cloud-report-v1 "
RSA_BITS = 2048
HOOK_PATH = ".claude/jarvis-failure-hook.py"
SETTINGS_PATH = ".claude/settings.json"
BRANCH = re.compile(r"chore/cloud-work-(?:j-\d{8}-\d{6}-[a-z0-9]{4}|job-[a-f0-9]{8})")
CREDITS = re.compile(r"credit balance.{0,40}(?:too low|exhausted|depleted|zero|ran out)|"
                     r"(?:out of|insufficient|not enough|no remaining) (?:usage |prepaid )?credits|"
                     r"credits (?:exhausted|depleted|ran out)|(?:out of|insufficient) (?:balance|quota)|insufficient_quota", re.I)
USAGE_LIMIT = re.compile(r"(?:usage|spend) limit (?:reached|exceeded)|(?:reached|exceeded).{0,50}(?:usage|spend) limits?\b|"
                         r"(?:you['’]ve|you have) hit your [^\n]{0,60}(?:limit|budget)\b", re.I)
REASONS = {"credits": "Claude credits exhausted", "usage_limit": "Claude usage limit reached",
           "billing": "Claude billing error"}
PROVIDER_TYPES = ("billing_error", "invalid_request_error", "invalid_request", "rate_limit_error", "rate_limit")
MESSAGES = ("Credit balance is too low", "Credit balance too low", "Out of usage credits", "Out of credits",
            "Usage limit reached", "Spend limit reached")


def report_fields(event):
    """Allow only fixed strings and an HTTP status in the diagnostic."""
    if not isinstance(event, dict) or event.get("hook_event_name") != "StopFailure":
        return None
    output = "\n".join(event[k] for k in ("last_assistant_message", "error_details") if isinstance(event.get(k), str))
    if CREDITS.search(output):
        reason = "credits"
    elif USAGE_LIMIT.search(output) or "enforced_spend_limit_reached" in output:
        reason = "usage_limit"
    elif event.get("error") == "billing_error":
        reason = "billing"
    else:
        return None
    error_type = re.search(r'"type"\s*:\s*"(' + "|".join(PROVIDER_TYPES) + r')"', output)
    message = next((phrase for phrase in MESSAGES if re.search(r"\b" + phrase + r"\b", output, re.I)), None)
    status = re.search(r"(?im)(?:\b(?:API error\s*:?|HTTP|status(?: code)?\s*[:=]?)\s*|^\s*)([45]\d\d)\b", output)
    return [reason, error_type.group(1) if error_type else
            event.get("error") if event.get("error") in PROVIDER_TYPES else None,
            message, int(status.group(1)) if status else None]


def report_keys():
    """Generate a per-job private key in memory and ship only its public key to Claude."""
    private = subprocess.run(["openssl", "genpkey", "-algorithm", "RSA", "-pkeyopt", "rsa_keygen_bits:%d" % RSA_BITS],
                             capture_output=True, timeout=15, check=True).stdout
    public = subprocess.run(["openssl", "pkey", "-pubout"], input=private, capture_output=True,
                            timeout=5, check=True).stdout
    return private, base64.b64encode(public).decode("ascii")


def crypt_report(key, data, encrypt):
    # The key travels through a pipe. Neither process arguments nor temporary files contain a private key.
    read_fd, write_fd = os.pipe()
    try:
        with os.fdopen(write_fd, "wb") as pipe:
            pipe.write(key)
        options = ["-encrypt", "-pubin"] if encrypt else ["-decrypt"]
        return subprocess.run(["openssl", "pkeyutl", *options, "-inkey", "/dev/fd/%d" % read_fd,
                               "-pkeyopt", "rsa_padding_mode:oaep", "-pkeyopt", "rsa_oaep_md:sha256"],
                              input=data, capture_output=True, pass_fds=(read_fd,), timeout=5, check=True).stdout
    finally:
        os.close(read_fd)


def read_report(subject, private_key):
    if not private_key or not subject.startswith(PREFIX) or len(subject) > 512:
        return None
    try:
        ciphertext = base64.b64decode(subject[len(PREFIX):], validate=True)
        if len(ciphertext) != RSA_BITS // 8:
            return None
        report = json.loads(crypt_report(private_key, ciphertext, encrypt=False))
    except (ValueError, OSError, subprocess.SubprocessError):
        return None
    if not isinstance(report, list) or len(report) != 4:
        return None
    reason, provider_type, message, status = report
    if (not isinstance(reason, str) or reason not in REASONS
            or provider_type not in (None, *PROVIDER_TYPES) or message not in (None, *MESSAGES)
            or (status is not None and (type(status) is not int or not 400 <= status <= 599))):
        return None
    return REASONS[reason], provider_type, message, status


def emit_report(branch, report, public_key, trailer):
    cwd = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

    def git(*args, content=None):
        return subprocess.run(["git", *args], cwd=cwd, input=content, capture_output=True, text=True,
                              timeout=10, check=True).stdout.strip()

    ref = "refs/heads/" + branch
    git("fetch", "--no-tags", "origin", ref)
    parent = git("rev-parse", "FETCH_HEAD")
    # Publish an empty commit on the same branch. The agent's local index and unpushed files stay on the VM.
    tree, subject = git("show", "-s", "--format=%T%n%s", parent).split("\n", 1)
    if subject.startswith(PREFIX):
        return
    ciphertext = crypt_report(public_key, json.dumps(report, separators=(",", ":")).encode("ascii"), encrypt=True)
    commit_message = PREFIX + base64.b64encode(ciphertext).decode("ascii")
    if trailer:
        commit_message += "\n\n" + trailer
    commit = git("commit-tree", tree, "-p", parent, "-F", "-", content=commit_message + "\n")
    git("push", "origin", commit + ":" + ref)


def main():
    branch, public_key, trailer = sys.argv[1:]
    if os.environ.get("CLAUDE_CODE_REMOTE") != "true" or not BRANCH.fullmatch(branch):
        return
    try:
        report = report_fields(json.loads(sys.stdin.read(65537)))
        if report:
            emit_report(branch, report, base64.b64decode(public_key, validate=True), trailer)
    except (OSError, ValueError, subprocess.SubprocessError):
        # Neither a hook payload nor raw Git output should reach the transcript.
        print("Jarvis could not relay the cloud failure.", file=sys.stderr)


if __name__ == "__main__":
    main()
