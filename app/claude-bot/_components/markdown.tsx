"use client"

import { memo, useRef, useState, type ComponentPropsWithoutRef } from "react"
import ReactMarkdown, { type Components } from "react-markdown"
import remarkGfm from "remark-gfm"
import rehypeHighlight from "rehype-highlight"
import { Check, Copy } from "lucide-react"
import "highlight.js/styles/github.css"

// Claude's replies as markdown: GitHub-flavoured (tables, lists, task lists) with code
// highlighting. Raw HTML in a reply is shown as text, never rendered, and images are
// shown as links, so a reply cannot load content from other sites.

function CodeBlock(props: ComponentPropsWithoutRef<"pre">) {
  const ref = useRef<HTMLPreElement>(null)
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(ref.current?.innerText ?? "")
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      /* clipboard blocked */
    }
  }
  return (
    <div className="group/code relative my-3">
      <button
        type="button"
        onClick={copy}
        className="absolute right-2 top-2 z-10 flex items-center gap-1 rounded border bg-background/90 px-2 py-1 text-xs text-muted-foreground opacity-0 transition-opacity hover:text-foreground focus-visible:opacity-100 group-hover/code:opacity-100"
        aria-label="Copy code"
      >
        {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
        {copied ? "Copied" : "Copy"}
      </button>
      <pre ref={ref} {...props} className="overflow-x-auto rounded-md border bg-muted/40 p-3 text-[13px] leading-relaxed" />
    </div>
  )
}

const components: Components = {
  pre: ({ node: _node, ...props }) => <CodeBlock {...props} />,
  code: ({ node: _node, className, ...props }) => {
    const block = /language-|hljs/.test(className ?? "")
    return block ? (
      <code className={className} {...props} />
    ) : (
      <code className="rounded bg-muted px-1 py-0.5 font-mono text-[0.9em]" {...props} />
    )
  },
  a: ({ node: _node, ...props }) => (
    <a {...props} target="_blank" rel="noopener noreferrer nofollow" className="text-primary underline underline-offset-2" />
  ),
  img: ({ src, alt }) => (
    <a href={typeof src === "string" ? src : undefined} target="_blank" rel="noopener noreferrer nofollow" className="text-primary underline">
      {alt || "image"}
    </a>
  ),
  p: ({ node: _node, ...props }) => <p className="my-2 leading-relaxed" {...props} />,
  ul: ({ node: _node, ...props }) => <ul className="my-2 list-disc space-y-1 pl-6" {...props} />,
  ol: ({ node: _node, ...props }) => <ol className="my-2 list-decimal space-y-1 pl-6" {...props} />,
  h1: ({ node: _node, ...props }) => <h1 className="mb-2 mt-4 text-xl font-semibold" {...props} />,
  h2: ({ node: _node, ...props }) => <h2 className="mb-2 mt-4 text-lg font-semibold" {...props} />,
  h3: ({ node: _node, ...props }) => <h3 className="mb-1 mt-3 text-base font-semibold" {...props} />,
  blockquote: ({ node: _node, ...props }) => <blockquote className="my-2 border-l-4 pl-3 text-muted-foreground" {...props} />,
  hr: () => <hr className="my-4" />,
  table: ({ node: _node, ...props }) => (
    <div className="my-3 overflow-x-auto">
      <table className="w-full border-collapse text-sm" {...props} />
    </div>
  ),
  th: ({ node: _node, ...props }) => <th className="border bg-muted/50 px-2 py-1 text-left font-medium" {...props} />,
  td: ({ node: _node, ...props }) => <td className="border px-2 py-1 align-top" {...props} />,
}

export const Markdown = memo(function Markdown({ text }: { text: string }) {
  return (
    <div className="break-words text-sm [&>*:first-child]:mt-0 [&>*:last-child]:mb-0">
      <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[[rehypeHighlight, { detect: true }]]} components={components}>
        {text}
      </ReactMarkdown>
    </div>
  )
})
