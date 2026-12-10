# Atelier — Static Photo Gallery for GitHub Pages

A fast, zero-build photography gallery designed to deploy cleanly on **GitHub Pages**, with a public visitor gallery at `/` and a login-protected admin portal at `/admin/`.

## Public Gallery vs Admin Portal

- **Public Gallery (`/`)**: Clean, read-only photography portfolio with Masonry, Grid, and Timeline views, album/tag filters, search, theme toggle, and full-screen lightbox.
- **Admin Portal (`/admin/` or `/admin`)**: Protected by an **Admin User ID & Password** login screen. Once signed in, you see the full gallery plus:
  - **GitHub Sync**: Connect your repository (`owner/repo`, `branch`, fine-grained PAT with `Contents: Read & Write`) and update Admin credentials.
  - **`+ Add Photos`**: Drag & drop images or paste image URLs, extract EXIF camera/date metadata automatically, and click **Save & Publish to GitHub** to commit new photos directly to your repo—which triggers GitHub Actions to rebuild and refresh your live website.
  - **Edit & Delete**: Update photo titles, tags, dates, locations, and captions or remove photos directly in the lightbox.

## Quick Start (Local Preview)

```bash
npm run dev
```

- Public gallery: [http://127.0.0.1:4173/](http://127.0.0.1:4173/)
- Admin portal: [http://127.0.0.1:4173/admin/](http://127.0.0.1:4173/admin/)

## Admin Credentials

Starter credentials for first-time setup:
- **Admin User ID**: `admin`
- **Password**: `changeme123`

Change them either inside `/admin/` (**GitHub Sync → Admin Login Credentials**) or from the terminal:

```bash
npm run set-admin <your-user-id> <your-new-password>
```

This writes a salted SHA-256 hash into `admin-config.json` (never storing your plaintext password).

## Deploying to GitHub Pages

1. Set your own admin credentials:
   ```bash
   npm run set-admin myadmin MyStrongPassword123
   ```
2. Push this project to a GitHub repository (`main` branch):
   ```bash
   git init
   git add .
   git commit -m "Initial photo gallery"
   git branch -M main
   git remote add origin https://github.com/<your-username>/<your-repo>.git
   git push -u origin main
   ```
3. In your GitHub repository, go to **Settings → Pages** and select **Source: GitHub Actions**.
4. Your public gallery goes live at `https://<your-username>.github.io/<your-repo>/` and your admin portal at `https://<your-username>.github.io/<your-repo>/admin/`.
