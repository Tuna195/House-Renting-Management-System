import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Modal, Table, Tag, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs from 'dayjs';
import { cronApi } from '../../api/cron';
import { getErrorMessage } from '../../api/client';
import type { CronRun, DraftJobSummary, InvoiceIssueCode } from '../../types';
import { formatPeriod } from '../../utils/format';
import { ISSUE_TITLES } from './InvoiceGenerateModal';

const TRIGGERS: Record<CronRun['trigger'], string> = { SCHEDULED: 'Tự động', INTERNAL: 'Tự động', MANUAL: 'Bạn chạy' };
const STATUS: Record<CronRun['status'], { color: string; label: string }> = {
  RUNNING: { color: 'processing', label: 'Đang chạy' },
  COMPLETED: { color: 'success', label: 'Hoàn tất' },
  FAILED: { color: 'error', label: 'Lỗi' },
};

function describeSummary(summary: DraftJobSummary) {
  const skipped = Object.entries(summary.issueCounts)
    .filter(([code]) => code !== 'ALREADY_EXISTS')
    .map(([code, count]) => `${count} ${ISSUE_TITLES[code as InvoiceIssueCode].toLowerCase()}`);
  const failed = summary.failedBuildings.length ? `; ${summary.failedBuildings.length} tòa lỗi` : '';
  return `Kỳ ${formatPeriod(summary.period)}: tạo ${summary.created} nháp${skipped.length ? ` · ${skipped.join(', ')}` : ''}${failed}`;
}

const columns: ColumnsType<CronRun> = [
  { title: 'Bắt đầu', dataIndex: 'startedAt', width: 140, render: (value: string) => dayjs(value).format('HH:mm DD/MM/YYYY') },
  { title: 'Nguồn', dataIndex: 'trigger', width: 90, render: (value: CronRun['trigger']) => TRIGGERS[value] },
  { title: 'Trạng thái', dataIndex: 'status', width: 110, render: (value: CronRun['status']) => <Tag color={STATUS[value].color}>{STATUS[value].label}</Tag> },
  {
    title: 'Kết quả',
    render: (_, run) => run.summary ? describeSummary(run.summary)
      : run.errorMessage ?? (run.trigger === 'MANUAL' ? '' : 'Kết quả đã gửi vào thông báo của bạn'),
  },
];

/** Lịch tạo hóa đơn nháp tự động: chạy ngay trong phạm vi tòa nhà của chủ nhà và xem các lần chạy gần đây. */
export function CronRunsModal({ onClose }: { onClose: () => void }) {
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const runs = useQuery({ queryKey: ['cron-runs'], queryFn: cronApi.runs });
  const runNow = useMutation({
    mutationFn: cronApi.runNow,
    onSuccess: (outcome) => {
      if (outcome.status === 'COMPLETED') message.success(`Đã tạo ${outcome.summary.created} hóa đơn nháp kỳ ${formatPeriod(outcome.summary.period)}`);
      else message.error(`Lần chạy bị lỗi: ${outcome.error}`);
      queryClient.invalidateQueries({ queryKey: ['cron-runs'] });
      queryClient.invalidateQueries({ queryKey: ['invoices'] });
    },
    onError: (error) => message.error(getErrorMessage(error)),
  });

  return (
    <Modal open title="Tạo hóa đơn nháp tự động" width={760} onCancel={onClose} footer={[
      <Button key="close" onClick={onClose}>Đóng</Button>,
      <Button key="run" type="primary" loading={runNow.isPending} onClick={() => runNow.mutate()}>Chạy ngay cho tháng trước</Button>,
    ]}>
      <Typography.Paragraph type="secondary">
        Hệ thống tự tạo nháp lúc 01:00 các ngày 1 đến 5 hằng tháng cho phòng đã đủ chỉ số; phòng đã có hóa đơn được giữ nguyên.
      </Typography.Paragraph>
      <Table<CronRun> rowKey="id" size="small" columns={columns} dataSource={runs.data} loading={runs.isLoading}
        pagination={false} scroll={{ x: 640 }} locale={{ emptyText: 'Chưa có lần chạy nào' }} />
    </Modal>
  );
}
