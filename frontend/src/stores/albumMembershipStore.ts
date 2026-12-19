/**
 * @file albumMembershipStore.ts
 * @description A counter that goes up whenever photos were added to or removed from an album, so views that list a photo's albums ("In albums") ask the server again.
 * Used by: albumActions, useItemAlbums.
 */
import { create } from 'zustand';
import { devtools } from 'zustand/middleware';

interface AlbumMembershipState {
  revision: number;
  bump: () => void;
}

export const useAlbumMembershipStore = create<AlbumMembershipState>()(
  devtools((set) => ({ revision: 0, bump: () => set((s) => ({ revision: s.revision + 1 }), false, 'bump') }), { name: 'albumMembershipStore' }),
);
