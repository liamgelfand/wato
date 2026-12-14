import { ImageResponse } from 'next/og'

export const alt = 'Wato: dare your friends'
export const size = { width: 1200, height: 630 }
export const contentType = 'image/png'

export default function Image() {
  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          background: '#0b1533',
          color: '#f5f1e6',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'center',
          padding: 80,
        }}
      >
        <div style={{ fontSize: 140, fontWeight: 800, color: '#d6ff3f' }}>wato.</div>
        <div style={{ fontSize: 56, marginTop: 24 }}>Dare your friends. Film it. Send the clip.</div>
      </div>
    ),
    size,
  )
}
