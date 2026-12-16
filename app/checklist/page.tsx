'use client';

import ChecklistTab from '@/components/ChecklistTab';

// Legacy route: the checklist now lives in the discovery hub (/discover),
// but this URL keeps working as a thin wrapper.
export default function ChecklistPage() {
    return <ChecklistTab />;
}
