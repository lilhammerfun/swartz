webkit_dmabuf := env('WEBKIT_DISABLE_DMABUF_RENDERER', if os() == 'linux' { '1' } else { '' })

[working-directory('app')]
desktop:
    WEBKIT_DISABLE_DMABUF_RENDERER={{ quote(webkit_dmabuf) }} pnpm exec tauri dev

[working-directory('app')]
dev:
    pnpm dev
