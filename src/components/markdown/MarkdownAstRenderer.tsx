import {
  createElement,
  memo,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import clsx from 'clsx'
import type {
  BlockContent,
  DefinitionContent,
  List as ListNode,
  PhrasingContent,
  Root,
  Table as TableNode,
} from 'mdast'
import { CitationLink } from '../search/CitationLink.js'
import { useTranslate } from '../../i18n/index.js'
import { copyText } from '../../utils/clipboard.js'
import { showToast } from '../base/toastState.js'
import { IconButton } from '../base/IconButton.js'
import { Modal } from '../base/Modal.js'
import {
  IconCopyOutline16,
  IconFullscreenOutline16,
  IconTableOutline16,
} from '../base/icons.js'
import { CodeBlock } from './CodeBlock.js'
import { ImageAsLink, Link } from './Link.js'
import { InlineMath, MathBlock } from './MathFormula.js'

const Html = memo(function Html({ value }: { value: string }) {
  if (/^<br\s*\/?>$/i.test(value)) {
    return <br />
  }
  return <span className="ds-markdown-html">{value}</span>
})

const List = memo(function List({ node, loading }: { node: ListNode; loading: boolean }) {
  const ListTag = node.ordered ? 'ol' : 'ul'
  return (
    <ListTag start={node.ordered ? node.start || undefined : undefined}>
      {node.children.map((child, index) => {
        // GFM: task item 的 checked 为 boolean；普通 listItem 为 null
        const checked = child.checked
        const isTaskItem = typeof checked === 'boolean'
        return (
          <li key={index} className={isTaskItem ? 'ds-markdown-task-list-item' : undefined}>
            {isTaskItem ? (
              // □ U+25A1 / ☑ U+2611
              <span className="ds-markdown-task-checkbox">{checked ? '☑  ' : '□  '}</span>
            ) : null}
            <MarkdownBlockContentOrDefinitionContent nodes={child.children} loading={loading} />
          </li>
        )
      })}
    </ListTag>
  )
})

const getTableRows = (node: TableNode) => {
  const columnCount = Math.max(0, ...node.children.map((row) => row.children.length))
  return node.children.map((row) =>
    Array.from({ length: columnCount }, (_, index) => row.children[index]?.children ?? [])
  )
}

const serializeMarkdownCell = (nodes: PhrasingContent[]): string =>
  nodes
    .map((node) => {
      switch (node.type) {
        case 'text':
        case 'inlineCode':
        case 'inlineMath':
        case 'html':
          return node.value
        case 'break':
          return '<br>'
        case 'emphasis':
          return `*${serializeMarkdownCell(node.children)}*`
        case 'strong':
          return `**${serializeMarkdownCell(node.children)}**`
        case 'delete':
          return `~~${serializeMarkdownCell(node.children)}~~`
        case 'link': {
          const title = node.title ? ` "${node.title.replaceAll('"', '\\"')}"` : ''
          return `[${serializeMarkdownCell(node.children)}](${node.url}${title})`
        }
        case 'image': {
          const title = node.title ? ` "${node.title.replaceAll('"', '\\"')}"` : ''
          return `![${node.alt ?? ''}](${node.url}${title})`
        }
        case 'citation':
          return `[${node.source.index}](${node.source.url})`
        case 'footnoteReference':
          return node.label ?? node.identifier
        default:
          return ''
      }
    })
    .join('')

const serializePlainCell = (nodes: PhrasingContent[]): string =>
  nodes
    .map((node) => {
      switch (node.type) {
        case 'text':
        case 'inlineCode':
        case 'inlineMath':
        case 'html':
          return node.value
        case 'break':
          return '\n'
        case 'emphasis':
        case 'strong':
        case 'delete':
        case 'link':
          return serializePlainCell(node.children)
        case 'image':
          return node.alt ?? ''
        case 'citation':
          return `[${node.source.index}]`
        case 'footnoteReference':
          return node.label ?? node.identifier
        default:
          return ''
      }
    })
    .join('')

const markdownTable = (node: TableNode) => {
  const rows = getTableRows(node).map((row) =>
    row.map((cell) => serializeMarkdownCell(cell).replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>').trim())
  )
  const columnCount = rows[0]?.length ?? 0
  const separator = Array.from({ length: columnCount }, (_, index) => {
    switch (node.align?.[index]) {
      case 'left':
        return ':---'
      case 'right':
        return '---:'
      case 'center':
        return ':---:'
      default:
        return '---'
    }
  })
  const formatRow = (row: string[]) => `| ${row.join(' | ')} |`
  return [
    ...(rows.length > 0 ? [formatRow(rows[0])] : []),
    formatRow(separator),
    ...rows.slice(1).map(formatRow),
  ].join('\n')
}

const plainTable = (node: TableNode) =>
  getTableRows(node)
    .map((row) =>
      row
        .map((cell) => serializePlainCell(cell).replace(/[\t\r\n]+/g, ' ').trim())
        .join('\t')
    )
    .join('\n')

const escapeHtml = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const htmlTable = (node: TableNode) => {
  const rows = getTableRows(node)
  return `<table>${rows
    .map(
      (row, rowIndex) =>
        `<tr>${row
          .map((cell) => {
            const tag = rowIndex === 0 ? 'th' : 'td'
            const value = escapeHtml(serializePlainCell(cell)).replace(/\r?\n/g, '<br>')
            return `<${tag}>${value}</${tag}>`
          })
          .join('')}</tr>`
    )
    .join('')}</table>`
}

const TableGrid = memo(function TableGrid({ node }: { node: TableNode }) {
  const columnCount = node.children[0]?.children.length
  return (
    <table>
      {node.children[0] ? (
        <thead>
          <tr>
            {node.children[0].children.map((cell, cellIndex) => {
              return (
                <th key={cellIndex}>
                  <MarkdownPhrasingContent nodes={cell.children} />
                </th>
              )
            })}
          </tr>
        </thead>
      ) : null}
      {node.children[1] ? (
        <tbody>
          {node.children.slice(1).map((row, rowIndex) => {
            const curColumnCount = row.children.length || 0
            return (
              <tr key={rowIndex}>
                {row.children.map((cell, cellIndex) => {
                  return (
                    <td key={cellIndex}>
                      <MarkdownPhrasingContent nodes={cell.children} />
                    </td>
                  )
                })}
                {/* 补齐到列数 */}
                {Array.from({ length: columnCount - curColumnCount }).map((_, idx) => (
                  <td key={`ptd_${idx}`} />
                ))}
              </tr>
            )
          })}
        </tbody>
      ) : null}
    </table>
  )
})

const Table = memo(function Table({ node }: { node: TableNode }) {
  const t = useTranslate()
  const [fullscreen, setFullscreen] = useState(false)
  const copyMarkdown = async () => {
    showToast((await copyText(markdownTable(node))) ? { key: 'copied' } : { key: 'copyFailed' })
  }
  const copyExcel = async () => {
    const plain = plainTable(node)
    let copied = false
    try {
      if (navigator.clipboard?.write && typeof ClipboardItem !== 'undefined') {
        await navigator.clipboard.write([
          new ClipboardItem({
            'text/html': new Blob([htmlTable(node)], { type: 'text/html' }),
            'text/plain': new Blob([plain], { type: 'text/plain' }),
          }),
        ])
        copied = true
      }
    } catch {
      copied = false
    }
    if (!copied) {
      copied = await copyText(plain)
    }
    showToast(copied ? { key: 'copied' } : { key: 'copyFailed' })
  }
  const toolbar = (showFullscreen: boolean) => (
    <div className="markdown-table-toolbar" role="toolbar" aria-label={t('markdownTableActions')}>
      {showFullscreen ? (
        <IconButton
          icon={<IconFullscreenOutline16 />}
          tooltip={t('markdownTableFullscreen')}
          onClick={() => setFullscreen(true)}
        />
      ) : null}
      <IconButton
        icon={<IconCopyOutline16 />}
        tooltip={t('markdownTableCopyMarkdown')}
        onClick={() => void copyMarkdown()}
      />
      <IconButton
        icon={<IconTableOutline16 />}
        tooltip={t('markdownTableCopyExcel')}
        onClick={() => void copyExcel()}
      />
    </div>
  )
  const stickyToolbar = (showFullscreen: boolean) => (
    <div className="markdown-table-sticky-actions">
      <div className="markdown-table-sticky-hotspot">{toolbar(showFullscreen)}</div>
    </div>
  )

  return (
    <>
      <div className="markdown-table-wrapper">
        {toolbar(true)}
        {stickyToolbar(true)}
        <div className="markdown-table-scroll">
          <TableGrid node={node} />
        </div>
      </div>
      {fullscreen ? (
        <Modal
          title={t('markdownTableFullscreenTitle')}
          closable
          className="markdown-table-dialog"
          mainClassName="markdown-table-dialog-main"
          onClose={() => setFullscreen(false)}
        >
          <div className="markdown-table-fullscreen">
            {toolbar(false)}
            <div className="markdown-table-fullscreen-scroller ds-markdown">
              {stickyToolbar(false)}
              <TableGrid node={node} />
            </div>
          </div>
        </Modal>
      ) : null}
    </>
  )
})

const MarkdownPhrasingContent = memo(function MarkdownPhrasingContent({
  nodes,
}: {
  nodes: PhrasingContent[]
}) {
  return (
    <>
      {nodes.map((node, index) => {
        return <MarkdownPhrasingContentItem key={index} node={node} />
      })}
    </>
  )
})

const MarkdownPhrasingContentItem = memo(function MarkdownPhrasingContentItem({
  node,
}: {
  node: PhrasingContent
}) {
  switch (node.type) {
    case 'inlineMath':
      return <InlineMath value={node.value} />
    case 'break':
      return <br />
    case 'emphasis':
      return (
        <em>
          <MarkdownPhrasingContent nodes={node.children} />
        </em>
      )
    case 'image':
      return <ImageAsLink node={node} />
    case 'html':
      return <Html value={node.value} />
    case 'inlineCode':
      return <code>{node.value}</code>
    case 'link':
      return (
        <Link node={node}>
          <MarkdownPhrasingContent nodes={node.children} />
        </Link>
      )
    case 'strong':
      return (
        <strong>
          <MarkdownPhrasingContent nodes={node.children} />
        </strong>
      )
    case 'text':
      return <TextContent>{node.value}</TextContent>
    case 'citation':
      return <CitationLink source={node.source} />
    default:
      // 删除线、脚注、引用式链接已在解析时换成文本
      return null
  }
})

// 按 \n 拆行插 <br>：源文每个换行（含软换行）都渲染为视觉换行
const TextContent = memo(function TextContent({ children }: { children: string }) {
  const result: ReactNode[] = []
  children.split(/\r?\n/).forEach((line, index) => {
    result.push(<span key={index + 's'}>{line}</span>, <br key={index + 'br'} />)
  })
  result.pop()
  return result
})

const MarkdownBlockContentOrDefinitionContent = memo(
  function MarkdownBlockContentOrDefinitionContent({
    nodes,
    loading,
  }: {
    nodes: Array<BlockContent | DefinitionContent>
    loading: boolean
  }) {
    return nodes.map((node, index) => {
      switch (node.type) {
        case 'math':
          return <MathBlock key={index} value={node.value} />
        case 'thematicBreak':
          return <hr key={index} />
        case 'blockquote':
          return (
            <blockquote key={index}>
              <MarkdownBlockContentOrDefinitionContent nodes={node.children} loading={loading} />
            </blockquote>
          )
        case 'html':
          return <Html key={index} value={node.value} />
        case 'heading':
          return node.children.length === 0
            ? null
            : createElement(
                `h${node.depth}`,
                { key: index },
                <MarkdownPhrasingContent nodes={node.children} />
              )
        case 'paragraph':
          return (
            <p key={index} className="ds-markdown-paragraph">
              <MarkdownPhrasingContent nodes={node.children} />
            </p>
          )
        case 'code':
          return (
            <CodeBlock
              key={index}
              code={node.value}
              infostring={node.lang || 'text'}
              loading={loading}
            />
          )
        case 'table':
          return <Table node={node} key={index} />
        case 'list':
          return <List key={index} node={node} loading={loading} />
        default:
          // 脚注与定义已在解析时换成段落
          return null
      }
    })
  }
)

export const MarkdownAstRenderer = memo(function MarkdownAstRenderer({
  ast,
  onUpdate,
  className,
  loading = false,
}: {
  ast: Root
  className?: string
  loading?: boolean
  /**
   * layoutEffect 之后触发 -> 进行页面滚动
   */
  onUpdate: () => void
}) {
  const onUpdateRef = useRef<() => void>(() => 0)
  onUpdateRef.current = onUpdate
  useLayoutEffect(() => {
    onUpdateRef.current()
  }, [ast.children])

  return useMemo(
    () => (
      <div className={clsx('ds-markdown', className)}>
        {/* 解析器在根节点下产出块级内容。 */}
        <MarkdownBlockContentOrDefinitionContent
          nodes={ast.children as Array<BlockContent | DefinitionContent>}
          loading={loading}
        />
      </div>
    ),
    [className, ast.children, loading]
  )
})
