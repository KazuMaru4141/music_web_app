# Music Widget

Android home-screen widget for the music rating web app
(https://music-web-app-kappa.vercel.app).

Stage 1 tabs:
- 🏆 ベスト: best-album ranking (2026 / 2007 / 1997), top 5 with covers and scores
- 📅 これから: upcoming release calendar (next 90 days)

Data: `/api/best?year=YYYY`, `/api/upcoming?days=90`.
Build: GitHub Actions produces a debug APK artifact on every push to main.
