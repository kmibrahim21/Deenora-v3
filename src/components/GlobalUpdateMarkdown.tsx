import React from 'react';
import ReactMarkdown from 'react-markdown';
import { linkifyMarkdown, getMarkdownComponents } from 'utils/markdownUtils';

interface GlobalUpdateMarkdownProps {
  message: string;
  isDark: boolean;
}

const GlobalUpdateMarkdown: React.FC<GlobalUpdateMarkdownProps> = ({ message, isDark }) => {
  return (
    <ReactMarkdown components={getMarkdownComponents(isDark)}>
      {linkifyMarkdown(message)}
    </ReactMarkdown>
  );
};

export default GlobalUpdateMarkdown;
