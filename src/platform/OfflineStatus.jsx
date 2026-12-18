import React, { useSyncExternalStore } from 'react'
import { offlineStatus, subscribeOffline } from './install.js'

export function OfflineStatus() {
  const status = useSyncExternalStore(subscribeOffline, offlineStatus)
  if (!import.meta.env.PROD) return null
  return (
    <p className="info-row">
      <span>
        <strong role="status">{status}</strong>
        <br />
        Use Install app or Add to Home Screen in your browser menu if available.
        Offline access covers the studio and bundled sounds. Remote samples and services may need a connection.
      </span>
    </p>
  )
}
