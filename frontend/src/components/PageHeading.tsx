import { Typography } from 'antd';
import type { ReactNode } from 'react';

export function PageHeading({ title, description, children }: {
  title: string;
  description?: string;
  children?: ReactNode;
}) {
  return (
    <header className="page-heading">
      <div>
        <Typography.Title level={1}>{title}</Typography.Title>
        {description && <Typography.Paragraph type="secondary">{description}</Typography.Paragraph>}
      </div>
      {children && <div className="page-heading-actions">{children}</div>}
    </header>
  );
}
