/**
 * @file PageEditorContext.tsx
 * @description Context for sharing page-related data with the page's blocks
 * 
 * This context provides the current page ID to all editor plugins,
 * enabling them to upload files, link to the page, etc.
 * Ported from planneer@a73f6b2:frontend/src/contexts/PageEditorContext.tsx
 */
/* eslint-disable react-refresh/only-export-components -- plugin modules export their components with the constants and helpers they share (hot reload falls back to a full reload) */
import { createContext, useContext, type ReactNode } from 'react';

interface PageEditorContextValue {
  /**
   * The ID of the page currently being edited
   */
  pageId: string | null;
}

const PageEditorContext = createContext<PageEditorContextValue | null>(null);

interface PageEditorProviderProps {
  pageId: string | null;
  children: ReactNode;
}

/**
 * Provider component that wraps the page editor
 */
export function PageEditorProvider({ pageId, children }: PageEditorProviderProps) {
  return (
    <PageEditorContext.Provider value={{ pageId }}>
      {children}
    </PageEditorContext.Provider>
  );
}

/**
 * Hook to get the current page ID, returns null if not in a provider
 */
export function useCurrentPageId(): string | null {
  const context = useContext(PageEditorContext);
  return context?.pageId ?? null;
}
