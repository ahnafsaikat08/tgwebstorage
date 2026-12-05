"""
One-time interactive helper to generate a Pyrogram STRING_SESSION.
Run: python generate_session.py
"""
import asyncio
from pyrogram import Client


async def main() -> None:
    print("=== Pyrogram String Session Generator ===")
    api_id_raw = input("Enter API_ID (from my.telegram.org): ").strip()
    api_hash = input("Enter API_HASH (from my.telegram.org): ").strip()

    if not api_id_raw.isdigit() or not api_hash:
        raise SystemExit("Invalid API_ID or API_HASH.")

    async with Client(
        name="session_generator",
        api_id=int(api_id_raw),
        api_hash=api_hash,
        in_memory=True,
    ) as app:
        session_string = await app.export_session_string()
        print("\nYour STRING_SESSION (keep this secret!):\n")
        print(session_string)
        print("\nPaste this value into pyrogram-worker/.env as STRING_SESSION=...\n")


if __name__ == "__main__":
    asyncio.run(main())
