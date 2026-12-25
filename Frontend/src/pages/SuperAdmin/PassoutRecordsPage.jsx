import { useCallback, useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RotateCcw, Search } from "lucide-react";
import { toast } from "sonner";
import { superAdminApi } from "@/services/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import ConfirmActionDialog from "@/components/Admin/ConfirmActionDialog";
import {
  DisclosureSection,
  EmptyState,
  FormField,
  PageHeader,
  SectionCard,
  StatusBadge,
} from "@/components/common/page-kit";

const unwrap = (value) => (Array.isArray(value) ? value : (value?.data || []));

function buildYearParams({ collegeId, year, page, departmentId, batchId, search }) {
  const params = new URLSearchParams({
    collegeId,
    page: String(page),
    limit: "20",
  });
  if (departmentId) params.set("departmentId", departmentId);
  if (batchId) params.set("batchId", batchId);
  if (search.trim()) params.set("search", search.trim());
  params.set("year", String(year));
  return params.toString();
}

function YearRecordsSection({
  year,
  count,
  collegeId,
  departmentId,
  batchId,
  search,
  reverseMutation,
  reverseTarget,
  setReverseTarget,
}) {
  const [yearPage, setYearPage] = useState(1);
  const [yearRecords, setYearRecords] = useState([]);
  const [yearPagination, setYearPagination] = useState({
    page: 1,
    limit: 20,
    total: 0,
    totalPages: 0,
  });
  const [yearLoading, setYearLoading] = useState(false);

  const loadRecords = useCallback(async (page) => {
    setYearLoading(true);
    try {
      const response = await superAdminApi.getPassoutRecords(
        `?${buildYearParams({ collegeId, year, page, departmentId, batchId, search })}`,
      );
      const data = unwrap(response.data || response);
      const pagination = response?.pagination || {};
      setYearRecords(data);
      setYearPagination({
        page: pagination.page || page,
        limit: pagination.limit || 20,
        total: pagination.total || 0,
        totalPages: pagination.totalPages || 0,
      });
    } finally {
      setYearLoading(false);
    }
  }, [collegeId, year, departmentId, batchId, search]);

  useEffect(() => {
    loadRecords(1);
  }, [loadRecords]);

  const handlePageChange = (page) => {
    setYearPage(page);
    loadRecords(page);
  };

  const handleReverse = (student) => {
    setReverseTarget(student);
  };

  return (
    <DisclosureSection
      title={`Passout ${year}`}
      description={`${count} record(s)${yearPagination.total ? ` · showing ${yearRecords.length} of ${yearPagination.total}` : ""}`}
      defaultOpen={false}
    >
      {yearLoading ? (
        <div className="p-4 text-center text-text-secondary">Loading records…</div>
      ) : yearRecords.length === 0 ? (
        <div className="p-4 text-center text-text-secondary">No records found for this year and filters.</div>
      ) : (
        <>
          <div className="overflow-x-auto rounded-lg border border-border">
            <table className="w-full min-w-[900px] text-left text-sm">
              <thead className="bg-muted/60 text-xs uppercase tracking-wide text-text-secondary">
                <tr>
                  <th className="p-3">Student</th>
                  <th className="p-3">Enrollment</th>
                  <th className="p-3">Department</th>
                  <th className="p-3">Batch</th>
                  <th className="p-3">Passout year</th>
                  <th className="p-3">Promoted</th>
                  <th className="p-3">Actions</th>
                </tr>
              </thead>
              <tbody>
                {yearRecords.map((student) => (
                  <tr key={student.id} className="border-t border-border">
                    <td className="p-3">
                      <p className="font-medium text-text-primary">{student.fullName || "-"}</p>
                      <p className="text-xs text-text-secondary">{student.email || "-"}</p>
                    </td>
                    <td className="p-3">
                      {student.enrollNumber || student.studentId || student.enrollmentNumber || "-"}
                    </td>
                    <td className="p-3">{student.department?.name || "-"}</td>
                    <td className="p-3">
                      {student.batches?.[0]?.name || student.batch?.name || "-"}
                    </td>
                    <td className="p-3">
                      <StatusBadge tone="info">{student.passoutYear || "-"}</StatusBadge>
                    </td>
                    <td className="p-3">
                      {student.passoutAt || student.archivedAt
                        ? new Date(student.passoutAt || student.archivedAt).toLocaleDateString()
                        : "-"}
                    </td>
                    <td className="p-3">
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={reverseMutation.isPending && reverseTarget?.id === student.id}
                        onClick={() => handleReverse(student)}
                      >
                        <RotateCcw className="size-4" /> Reverse
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="mt-4 flex items-center justify-between gap-3 text-sm text-text-secondary">
            <span>
              Page {yearPagination.page} of {yearPagination.totalPages || 1}
            </span>
            <div className="flex gap-2">
              <Button
                size="sm"
                variant="outline"
                disabled={yearPage <= 1 || yearLoading}
                onClick={() => handlePageChange(yearPage - 1)}
              >
                Previous
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={yearPage >= yearPagination.totalPages || yearLoading}
                onClick={() => handlePageChange(yearPage + 1)}
              >
                Next
              </Button>
            </div>
          </div>
        </>
      )}
    </DisclosureSection>
  );
}

export default function PassoutRecordsPage() {
  const queryClient = useQueryClient();
  const [collegeId, setCollegeId] = useState("");
  const [departmentId, setDepartmentId] = useState("");
  const [batchId, setBatchId] = useState("");
  const [search, setSearch] = useState("");
  const [reverseTarget, setReverseTarget] = useState(null);

  const collegesQuery = useQuery({
    queryKey: ["passout-record-colleges"],
    queryFn: () => superAdminApi.getColleges(),
  });

  const departmentsQuery = useQuery({
    queryKey: ["passout-record-departments", collegeId],
    queryFn: () =>
      superAdminApi.getDepartments(`?collegeId=${encodeURIComponent(collegeId)}&limit=100`),
    enabled: Boolean(collegeId),
  });

  const batchesQuery = useQuery({
    queryKey: ["passout-record-batches", collegeId],
    queryFn: () =>
      superAdminApi.getBatches(`?collegeId=${encodeURIComponent(collegeId)}&limit=100`),
    enabled: Boolean(collegeId),
  });

  const yearsQuery = useQuery({
    queryKey: ["passout-record-years", collegeId],
    queryFn: () =>
      superAdminApi.getPassoutRecordYears(`?collegeId=${encodeURIComponent(collegeId)}`),
    enabled: Boolean(collegeId),
  });

  const reverseMutation = useMutation({
    mutationFn: (student) =>
      superAdminApi.reversePassout({
        collegeId,
        studentIds: [student.id],
        reason: "Wrong passout promotion reversed by Super-Admin",
        confirmation: true,
      }),
    onSuccess: () => {
      setReverseTarget(null);
      toast.success("Passout promotion reversed");
      queryClient.invalidateQueries({ queryKey: ["passout-records"] });
      queryClient.invalidateQueries({ queryKey: ["passout-record-years"] });
    },
    onError: (error) => toast.error(error?.message || "Unable to reverse passout promotion"),
  });

  const colleges = unwrap(collegesQuery.data);
  const departments = unwrap(departmentsQuery.data);
  const batches = unwrap(batchesQuery.data);
  const years = useMemo(() => unwrap(yearsQuery.data), [yearsQuery.data]);

  const totalPassoutStudents = useMemo(
    () => years.reduce((sum, item) => sum + Number(item.count || 0), 0),
    [years],
  );

  if (!collegeId) {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Passout Records"
          description="Students promoted to the Passout category, grouped by passout year. Historical academic records remain preserved."
        />
        <EmptyState
          title="Select a college"
          description="Choose a college to browse its passout records. Every view is scoped to the selected college."
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Passout Records"
        description="Students promoted to the Passout category, grouped by passout year. Historical academic records remain preserved."
      />

      <SectionCard title="Record filters" description="Filter passout records by college, department, batch, or search term. Records are grouped by passout year below.">
        <div className="grid gap-4 md:grid-cols-4">
          <FormField label="College" htmlFor="passout-record-college" required>
            <select
              id="passout-record-college"
              className="ui-select w-full"
              value={collegeId}
              onChange={(event) => {
                setCollegeId(event.target.value);
                setDepartmentId("");
                setBatchId("");
                setSearch("");
              }}
            >
              <option value="">Select a college</option>
              {colleges.map((college) => (
                <option key={college.id} value={college.id}>
                  {college.name}
                </option>
              ))}
            </select>
          </FormField>
          <FormField label="Department">
            <select
              className="ui-select w-full"
              value={departmentId}
              onChange={(event) => setDepartmentId(event.target.value)}
              disabled={!collegeId}
            >
              <option value="">All departments</option>
              {departments.map((department) => (
                <option key={department.id} value={department.id}>
                  {department.name}
                </option>
              ))}
            </select>
          </FormField>
          <FormField label="Batch">
            <select
              className="ui-select w-full"
              value={batchId}
              onChange={(event) => setBatchId(event.target.value)}
              disabled={!collegeId}
            >
              <option value="">All batches</option>
              {batches.map((batch) => (
                <option key={batch.id} value={batch.id}>
                  {batch.name}
                </option>
              ))}
            </select>
          </FormField>
          <FormField label="Search">
            <div className="relative">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-text-secondary"
              />
              <Input
                className="pl-9"
                placeholder="Name, email or enrollment number"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                disabled={!collegeId}
              />
            </div>
          </FormField>
        </div>
      </SectionCard>

      <SectionCard
        title="Passout Records · All years"
        description={`${totalPassoutStudents} record(s) across {years.length} passout year(s)`}
      >
        {years.length === 0 ? (
          <EmptyState
            title="No passout records"
            description="No students have been promoted to the Passout category for this college yet."
          />
        ) : (
          <div className="space-y-4">
            {years.map((yearItem) => (
              <YearRecordsSection
                key={yearItem.year}
                year={Number(yearItem.year)}
                count={Number(yearItem.count)}
                collegeId={collegeId}
                departmentId={departmentId}
                batchId={batchId}
                search={search}
                reverseMutation={reverseMutation}
                reverseTarget={reverseTarget}
                setReverseTarget={setReverseTarget}
              />
            ))}
          </div>
        )}
      </SectionCard>

      <ConfirmActionDialog
        open={Boolean(reverseTarget)}
        onOpenChange={(open) => {
          if (!open && !reverseMutation.isPending) setReverseTarget(null);
        }}
        title="Reverse passout promotion"
        description={
          reverseTarget
            ? `Restore ${reverseTarget.fullName || "this student"} to the active student category? Access will be restored, while the original passout and reversal history remains preserved.`
            : ""
        }
        confirmLabel={reverseMutation.isPending ? "Reversing…" : "Reverse promotion"}
        confirmVariant="destructive"
        onConfirm={() => reverseMutation.mutateAsync(reverseTarget)}
      />
    </div>
  );
}
