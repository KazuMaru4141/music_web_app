'use client';

import { Suspense, useEffect } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';

// Legacy /reports route: redirect into STATS, preserving period query if present.
function RedirectInner() {
    const router = useRouter();
    const params = useSearchParams();
    useEffect(() => {
        const type = params.get('type') || params.get('tab');
        const value = params.get('value') || '';
        let q = '?tab=month';
        if (type === 'year') {
            const y = value.slice(0, 4) || params.get('year') || '';
            q = y ? `?tab=year&year=${y}` : '?tab=year';
        } else if (value) {
            const [y, m] = value.split('-');
            q = `?tab=month&year=${y}&month=${parseInt(m || '1', 10)}`;
        } else if (params.get('year')) {
            q = `?tab=month&year=${params.get('year')}&month=${params.get('month') || '1'}`;
        }
        router.replace(`/library${q}`);
    }, [params, router]);
    return null;
}

export default function ReportsPage() {
    return (
        <Suspense fallback={null}>
            <RedirectInner />
        </Suspense>
    );
}
