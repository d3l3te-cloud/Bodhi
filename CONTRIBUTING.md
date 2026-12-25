# Contributing to Bodhi (बोधि)

Bodhi is structured so two developers (or two coding agents on separate machines) can build **Spaces** and **Tutor** in parallel with minimal merge conflicts.

---

## Branching Strategy

| Branch | Purpose | Who merges / pushes |
| --- | --- | --- |
| `main` | Stable, working version | Via Pull Request from `dev` (or hotfixes) |
| `dev` | Shared integration branch | PRs from `feat/*` branches |
| `feat/spaces` | Spaces, Live Voice, Audio Studio, Flashcards, Exports | Spaces owner |
| `feat/tutor` | Bodhi Tutor (`backend/features/interactive/` + synced animations) | Tutor owner |

### Typical Daily Workflow

1. **Pull latest changes** before starting work:
   ```bash
   git checkout dev
   git pull origin dev
   git checkout feat/tutor      # (or feat/spaces)
   git merge dev
   ```

2. **Work only inside your module folder** whenever possible:
   - **Spaces work**: `backend/features/spaces/` + `#view-spaces` / `#voiceOverlay`
   - **Tutor work**: `backend/features/interactive/` + `#view-tutor`
   - **Shared core** (`backend/core/sarvam_client.py`, `backend/core/config.py`, `backend/main.py`): coordinate briefly or keep changes small & additive.

3. **Commit small, clear chunks**:
   ```bash
   git add .
   git commit -m "feat(tutor): add home science deterministic safety gate"
   git push origin feat/tutor
   ```

4. **Open a Pull Request** on GitHub:
   - `feat/tutor` → `dev` (or `feat/spaces` → `dev`)
   - Once tested together on `dev`, merge `dev` → `main`.

---

## Local Setup Checklist

- Copy `.env.example` to `.env` and add your own `SARVAM_API_KEY`.
- Never commit `.env`, `data/`, or `projects/` (all are listed in `.gitignore`).
- Before pushing:
  - Python check: `python -m py_compile backend/main.py`
  - JS check: `node --check frontend/app.js`
  - Smoke check server: `python -m uvicorn backend.main:app --reload --port 8000`
