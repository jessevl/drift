/**
 * @file actionMenuData.tsx
 * @description The blocks the slash menu offers, in groups (Text, Lists, Blocks, Media, Embeds), with their icons, markdown shortcuts and the aliases a person might type for them ("h2", "todo", "hr").
 * Used by: page-editor's block registry.
 * Icons are Drift line icons where one fits; the headings keep their mono label, and blocks without a matching drawing (quote, divider, table, contents, tabs, columns) keep the shared set until they are drawn.
 * 
 * Centralizes block definitions so the desktop menu and the phone's insert menu list the same blocks.
 * Ported from planneer@a73f6b2:frontend/src/plugins/yoopta/shared/menu/actionMenuData.tsx
 */
import React from 'react';
import { QuoteIcon, MinusIcon, TableIcon, TableOfContentsIcon, LayoutIcon } from '@frameer/components/common/Icons';
import { Columns2 as ColumnsIcon } from '@/items/icons/lucide';
import { LineIcon } from '@frameer/icons/LineIcon';

// ============================================================================
// TYPES
// ============================================================================

export interface BlockOption {
  type: string;
  title: string;
  description?: string;
  icon: React.ReactNode;
  group: string;
  shortcut?: string;
  /** Other words for the block; the menu matches them like the name (`h2` finds Heading 2). */
  aliases?: readonly string[];
}

// ============================================================================
// BLOCK OPTIONS DATA
// ============================================================================

const OPTIONS: BlockOption[] = [
  // Basic blocks
  { type: 'Paragraph', title: 'Text', description: 'Plain text block', icon: <LineIcon name="text" size={20} inherit />, group: 'Text', aliases: ['p', 'plain', 'paragraph', 'text'] },
  { type: 'HeadingOne', title: 'Heading 1', description: 'Large heading', icon: <span className="font-mono text-sm font-bold">H1</span>, group: 'Text', shortcut: '#', aliases: ['h1', 'heading1', 'title', 'heading'] },
  { type: 'HeadingTwo', title: 'Heading 2', description: 'Medium heading', icon: <span className="font-mono text-sm font-bold">H2</span>, group: 'Text', shortcut: '##', aliases: ['h2', 'heading2', 'subtitle', 'heading'] },
  { type: 'HeadingThree', title: 'Heading 3', description: 'Small heading', icon: <span className="font-mono text-sm font-bold">H3</span>, group: 'Text', shortcut: '###', aliases: ['h3', 'heading3', 'heading'] },
  { type: 'BulletedList', title: 'Bulleted list', description: 'Create a list with bullets', icon: <LineIcon name="list" size={20} inherit />, group: 'Lists', shortcut: '-', aliases: ['ul', 'bullets', 'bullet', 'list'] },
  { type: 'NumberedList', title: 'Numbered list', description: 'Create a numbered list', icon: <span className="text-sm font-mono font-medium">1.</span>, group: 'Lists', shortcut: '1.', aliases: ['ol', 'ordered', 'numbers', 'list'] },
  { type: 'TodoList', title: 'To-do list', description: 'Track tasks with checkboxes', icon: <LineIcon name="complete" size={20} inherit />, group: 'Lists', shortcut: '[]', aliases: ['todo', 'checkbox', 'task', 'check'] },
  
  // Content
  { type: 'Blockquote', title: 'Quote', description: 'Capture a quote', icon: <QuoteIcon className="w-5 h-5" />, group: 'Text', aliases: ['quote', 'blockquote', 'cite'] },
  { type: 'Code', title: 'Code', description: 'Code that keeps its spaces and lines', icon: <LineIcon name="code" size={20} inherit />, group: 'Blocks', shortcut: '```', aliases: ['code', 'snippet', 'pre', 'fence', 'monospace', 'script'] },
  { type: 'Toggle', title: 'Toggle', description: 'A line that hides what is inside it', icon: <LineIcon name="chevronright" size={20} inherit />, group: 'Blocks', shortcut: '+', aliases: ['toggle', 'collapse', 'collapsible', 'fold', 'details', 'expand', 'accordion', 'summary'] },
  { type: 'Callout', title: 'Callout', description: 'Highlight important info', icon: <LineIcon name="info" size={20} inherit />, group: 'Blocks', aliases: ['note', 'info', 'tip', 'alert'] },
  { type: 'Divider', title: 'Divider', description: 'Visual separator', icon: <MinusIcon className="w-5 h-5" />, group: 'Blocks', aliases: ['hr', 'rule', 'line', 'separator'] },
  { type: 'AdvancedTable', title: 'Table', description: 'Rows and columns of text, with colors and headers', icon: <TableIcon className="w-5 h-5" />, group: 'Blocks', aliases: ['grid', 'rows', 'columns', 'spreadsheet'] },
  { type: 'TableOfContents', title: 'Table of Contents', description: 'Navigate document headings', icon: <TableOfContentsIcon className="w-5 h-5" />, group: 'Blocks', aliases: ['toc', 'contents', 'outline'] },
  { type: 'Tabs', title: 'Tabs', description: 'Tabbed content panels', icon: <LayoutIcon className="w-5 h-5" />, group: 'Blocks', aliases: ['tabbed', 'panels'] },
  { type: 'Columns', title: 'Columns', description: 'Side-by-side block layout', icon: <ColumnsIcon className="w-5 h-5" />, group: 'Blocks', aliases: ['cols', 'layout', 'side by side'] },

  // Links & Media
  { type: 'InternalLink', title: 'Link to item', description: 'Link to a page, task list or file', icon: <LineIcon name="copylink" size={20} inherit />, group: 'Embeds', aliases: ['mention', 'at', 'page link'] },
  { type: 'EmbedExisting', title: 'Embed existing…', description: 'Show a page, task list, whiteboard or file here', icon: <LineIcon name="quickview" size={20} inherit />, group: 'Embeds', aliases: ['embed', 'existing', 'file', 'item'] },
  { type: 'SmartFolder', title: 'Smart folder', description: 'Show a live, saved question here', icon: <LineIcon name="smartfolder" size={20} inherit />, group: 'Embeds', aliases: ['smart', 'query', 'saved search'] },
  { type: 'EmbedBase', title: 'Database', description: 'Embed a database here, or make a new one next to this page', icon: <LineIcon name="bases" size={20} inherit />, group: 'Embeds', aliases: ['base', 'db', 'table', 'database'] },
  { type: 'NewWhiteboard', title: 'New whiteboard here', description: 'Make a whiteboard next to this page and embed it', icon: <LineIcon name="whiteboards" size={20} inherit />, group: 'Embeds', aliases: ['whiteboard', 'board', 'canvas', 'draw'] },
  { type: 'Bookmark', title: 'Bookmark', description: 'Save a link as visual bookmark', icon: <LineIcon name="open" size={20} inherit />, group: 'Media', aliases: ['link', 'url', 'website', 'web'] },
  { type: 'Image', title: 'Image', description: 'Upload or embed an image', icon: <LineIcon name="cover" size={20} inherit />, group: 'Media', aliases: ['img', 'picture', 'photo', 'upload'] },
  // Temporarily disabled until fully implemented and styled:
  // Video, File, Embed
];

/** The groups in the order the menu lists them. */
const GROUP_ORDER = ['Text', 'Lists', 'Blocks', 'Media', 'Embeds'];

/** The options with each group's blocks together, in the order of `GROUP_ORDER` (the menu draws a label wherever the group changes). */
export const BLOCK_OPTIONS: BlockOption[] = [...OPTIONS].sort((a, b) => GROUP_ORDER.indexOf(a.group) - GROUP_ORDER.indexOf(b.group));
