import { PageHeaderSkeleton, TableSkeleton } from "@/components/ui/skeleton";

export default function PreviewReportsLoading() {
  return (
    <div>
      <PageHeaderSkeleton />
      <TableSkeleton rows={6} />
    </div>
  );
}
