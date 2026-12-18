#!/usr/bin/env python3
"""Open a private Morrow session using the Mac owner's Railway CLI access."""
import argparse
import json
import os
import shlex
import subprocess
import webbrowser
from pathlib import Path
from urllib.parse import urlencode

os.environ["PATH"] += ":/opt/homebrew/bin:/usr/local/bin"
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--copy-code", action="store_true", help="Copy a code for another device")
args = parser.parse_args()
issue = """import asyncio,os,json
from datetime import datetime,timezone
from app.services.auth.auth_store import get_auth_store
from app.services.auth.auth import MAGIC_LINK_TTL,new_opaque_token,hash_token
async def main():
    store=get_auth_store()
    user=await store.get_user_by_id(os.environ['AGENT_CRON_USER_ID'])
    code=new_opaque_token()
    await store.create_magic_link(email=user.email,token_hash=hash_token(code),
        expires_at=datetime.now(timezone.utc)+MAGIC_LINK_TTL)
    print('RESULT'+json.dumps(dict(email=user.email,token=code)))
asyncio.run(main())"""
raw = subprocess.check_output(
    ["railway", "ssh", "-s", "AutonomousTradeAgents", "-e", "autonomous",
     "python -c " + shlex.quote(issue)],
    cwd=Path(__file__).resolve().parents[1], text=True,
)
pair = json.loads(next(line[6:] for line in raw.splitlines() if line.startswith("RESULT")))
if args.copy_code:
    subprocess.run(["pbcopy"], input=pair["token"], text=True, check=True)
    print("Code copied. Enter your account email and paste the code within 15 minutes.")
else:
    url = "https://autonomoustradeagents-autonomous.up.railway.app/auth/verify#"
    if not webbrowser.open(url + urlencode(pair)):
        raise SystemExit("Browser unavailable. Run again with --copy-code.")
