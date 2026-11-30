# 153. CV Editor

- Status: Ready for review
- Owner: Codex
- Owner model: Inherited
- Source: Owner-supplied CV Editor build plan and master PDF
- Touches: Authenticated tool launcher, CV route, private Supabase persistence, A4 preview and export

Build an authenticated CV editor with a private master and independent application copies. Keep real CV content outside Git and the frontend bundle. The supplied PDF is the master reference. The owner approved account-level Supabase sync for documents and presets.

## Execution

1. Define and validate the document model and synthetic example. Add owner-only persistence for separate documents and reusable theme presets, with atomic revision checks.
2. Render the reference layout with measured A4 pagination, a continuous sidebar, and a timeline.
3. Add content editing, tailored copies, undo, and conflict-aware autosave.
4. Add design controls, live preview selection, and reusable presets.
5. Export the current draft to PDF and editable Word. Verify the actual files and exercise the full tailoring workflow.

The private master can be installed through the editor using an owner-supplied import file. Use fictional data for automated tests and shared previews.

## Review and verification

- Open the signed-in CV library at `#/cv`. The editor is in `web/src/routes/CvEditor.tsx` and `web/src/routes/cv-editor/`. The versioned document model, pagination, and Word export are in `web/src/lib/cv*.ts`.
- The route requires `supabase/migrations/20261129120000_private_cv_editor.sql`. Apply it through the normal release process. The migration uses owner-only row-level security and revision-checked writes for CVs and design presets.
- Verify from `web/` with `npm run lint`, `npm run test`, `npm run build`, `npm run verify:build-security` and `npx playwright test`. Verify database policies with `supabase test db --local` from the repository root.
- The fictional baseline uses 24 bullets across two A4 pages. The save-sync workflow checks the master and tailored copy after reload, including an export while the newest edit is unsaved. Local browser checks covered desktop and widths of 390 and 320 pixels.
- The PDF uses the browser print dialog and the same A4 composition as the preview. Word uses editable tables and native lists. It has square corners and a simpler timeline, and installed fonts can affect wrapping and pagination. Visual and editable round-trip checks used LibreOffice 7.4.7.2.
