import React, { useState, useEffect } from 'react';
import { 
  LayoutDashboard, 
  CheckSquare, 
  UploadCloud, 
  FileText, 
  AlertTriangle, 
  CheckCircle, 
  Activity, 
  Search, 
  Edit3, 
  Eye, 
  Terminal, 
  Building,
  TrendingUp,
  Award,
  Globe,
  Clock,
  X
} from 'lucide-react';

// API Configuration
const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:8000/api';

interface Org {
  id: string;
  name: string;
}

interface MetricSummary {
  total_emissions_t: number;
  pending_count: number;
  suspicious_count: number;
  approved_count: number;
  scope_breakdown_t: {
    [key: string]: number;
  };
  category_breakdown: Array<{
    category: string;
    emissions_t: number;
    count: number;
  }>;
  monthly_trend: Array<{
    month: string;
    emissions_t: number;
  }>;
}

interface IngestJob {
  id: string;
  source_type: string;
  filename: string;
  status: string;
  raw_data_summary: string;
  created_at: string;
  activities_count: number;
}

interface ActivityRow {
  id: string;
  source_row_index: number;
  source_type: string;
  filename: string;
  scope: number;
  category: string;
  description: string;
  raw_quantity: string;
  raw_unit: string;
  normalized_quantity: string;
  normalized_unit: string;
  co2_emissions: string;
  emission_factor_used: string;
  status: string;
  validation_errors: string[];
  is_edited: boolean;
  created_at: string;
  source_data_json: any;
  approved_by?: string;
  approved_at?: string;
  audit_history: Array<{
    user: string;
    action: string;
    changes: any;
    comment: string;
    timestamp: string;
  }>;
}

export default function App() {
  const [organizations, setOrganizations] = useState<Org[]>([]);
  const [selectedOrgId, setSelectedOrgId] = useState<string>('');
  const [activeTab, setActiveTab] = useState<string>('dashboard');
  
  // Dashboard Metrics
  const [metrics, setMetrics] = useState<MetricSummary | null>(null);
  
  // Ingest Jobs list
  const [jobs, setJobs] = useState<IngestJob[]>([]);
  
  // Activity rows state
  const [activities, setActivities] = useState<ActivityRow[]>([]);
  const [loading, setLoading] = useState<boolean>(false);
  
  // Filter/Search states
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [scopeFilter, setScopeFilter] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<string>('');
  
  // Bulk selection
  const [selectedRows, setSelectedRows] = useState<string[]>([]);
  
  // Modal states
  const [isEditModalOpen, setIsEditModalOpen] = useState<boolean>(false);
  const [activeRow, setActiveRow] = useState<ActivityRow | null>(null);
  const [editQty, setEditQty] = useState<string>('');
  const [editStatus, setEditStatus] = useState<string>('');
  const [editComment, setEditComment] = useState<string>('');
  const [isRecalculating, setIsRecalculating] = useState<boolean>(false);

  // Raw inspector modal
  const [isRawModalOpen, setIsRawModalOpen] = useState<boolean>(false);
  const [rawPayload, setRawPayload] = useState<any>(null);

  // Ingestion job uploads & logs
  const [uploadSource, setUploadSource] = useState<string>('SAP');
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [terminalLogs, setTerminalLogs] = useState<string[]>([]);
  const [isIngesting, setIsIngesting] = useState<boolean>(false);

  // Fallback mode if backend is not started yet (ensures fully functional interactive prototype!)
  const [isFallbackMode, setIsFallbackMode] = useState<boolean>(false);

  // Setup sample DB if completely blank
  useEffect(() => {
    fetchOrganizations();
  }, []);

  useEffect(() => {
    if (selectedOrgId) {
      loadDashboardData();
    }
  }, [selectedOrgId]);

  const addLog = (msg: string, type: 'info' | 'success' | 'error' = 'info') => {
    const timestamp = new Date().toLocaleTimeString();
    setTerminalLogs(prev => [...prev, `[${timestamp}] [${type.toUpperCase()}] ${msg}`]);
  };

  const fetchOrganizations = async () => {
    try {
      const res = await fetch(`${API_BASE}/organizations/`);
      if (!res.ok) throw new Error('API down');
      const data = await res.json();
      
      if (data.length === 0) {
        // Initialize sample Org in DB
        const createRes = await fetch(`${API_BASE}/organizations/`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: 'Chevron Enterprise Client' })
        });
        const newOrg = await createRes.json();
        
        // Seed standard plant mappings in the database for client!
        await fetch(`${API_BASE}/plant-lookups/`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            organization: newOrg.id,
            plant_code: 'WERKS-DE01',
            facility_name: 'Munich Clean Logistics Facility',
            country: 'Germany',
            region: 'Bavaria'
          })
        });
        await fetch(`${API_BASE}/plant-lookups/`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            organization: newOrg.id,
            plant_code: 'WERKS-US01',
            facility_name: 'Houston Manufacturing Plant',
            country: 'USA',
            region: 'Texas'
          })
        });

        setOrganizations([newOrg]);
        setSelectedOrgId(newOrg.id);
      } else {
        setOrganizations(data);
        setSelectedOrgId(data[0].id);
      }
      setIsFallbackMode(false);
    } catch (e) {
      console.warn('API unavailable, running in local fallback mock mode.', e);
      setIsFallbackMode(true);
      // Load offline high-fidelity mock data!
      setOrganizations([
        { id: 'offline-chevron', name: 'Chevron Enterprise Client (Offline Sim)' },
        { id: 'offline-nike', name: 'Global Apparel Ltd (Offline Sim)' }
      ]);
      setSelectedOrgId('offline-chevron');
    }
  };

  // Seed sample data in fallback mode or backend
  const loadDashboardData = async () => {
    setLoading(true);
    if (isFallbackMode) {
      // Mock metrics
      setMetrics({
        total_emissions_t: 146.85,
        pending_count: 8,
        suspicious_count: 3,
        approved_count: 12,
        scope_breakdown_t: {
          'Scope 1': 65.50,
          'Scope 2': 48.20,
          'Scope 3': 33.15
        },
        category_breakdown: [
          { category: 'Stationary Combustion - Diesel', emissions_t: 65.50, count: 5 },
          { category: 'Purchased Electricity', emissions_t: 48.20, count: 8 },
          { category: 'Business Travel - Flights', emissions_t: 28.30, count: 6 },
          { category: 'Business Travel - Hotels', emissions_t: 3.25, count: 3 },
          { category: 'Business Travel - Ground', emissions_t: 1.60, count: 1 }
        ],
        monthly_trend: [
          { month: 'Jan 2026', emissions_t: 24.10 },
          { month: 'Feb 2026', emissions_t: 28.50 },
          { month: 'Mar 2026', emissions_t: 31.25 },
          { month: 'Apr 2026', emissions_t: 29.80 },
          { month: 'May 2026', emissions_t: 33.20 }
        ]
      });

      setJobs([
        {
          id: 'job-1',
          source_type: 'SAP',
          filename: 'sap_alv_fuels_may.csv',
          status: 'SUCCESS',
          raw_data_summary: 'Parsed SAP CSV flat-file with 5 fuel transaction rows.',
          created_at: new Date(Date.now() - 1000 * 60 * 60 * 2).toISOString(),
          activities_count: 5
        },
        {
          id: 'job-2',
          source_type: 'UTILITY',
          filename: 'pge_portal_electric_q1.csv',
          status: 'SUCCESS',
          raw_data_summary: 'Parsed Utility PGE CSV billing portal export, pro-rated to calendar months.',
          created_at: new Date(Date.now() - 1000 * 60 * 60 * 24).toISOString(),
          activities_count: 8
        },
        {
          id: 'job-3',
          source_type: 'TRAVEL',
          filename: 'Simulated API Pull (Concur)',
          status: 'SUCCESS',
          raw_data_summary: 'Simulated Concur API pull, parsed 10 travel bookings segments (flights, hotels, ground).',
          created_at: new Date(Date.now() - 1000 * 60 * 60 * 48).toISOString(),
          activities_count: 10
        }
      ]);

      const mockRows: ActivityRow[] = [
        {
          id: 'act-1',
          source_row_index: 0,
          source_type: 'SAP',
          filename: 'sap_alv_fuels_may.csv',
          scope: 1,
          category: 'Stationary Combustion - Diesel',
          description: 'Diesel combustion at Munich Clean Logistics Facility (PO: 4500010201)',
          raw_quantity: '1250.50',
          raw_unit: 'Liters',
          normalized_quantity: '1250.50',
          normalized_unit: 'Liters',
          co2_emissions: '3351.34',
          emission_factor_used: 'EPA Stationary Combustion (2024): 2.68 kg CO2e per Liter of Diesel',
          status: 'PENDING_REVIEW',
          validation_errors: [],
          is_edited: false,
          created_at: '2026-05-27T10:00:00Z',
          source_data_json: {
            "EBELN": "4500010201",
            "EBELP": "10",
            "BEDAT": "27.05.2026",
            "MATNR": "MAT-DIESEL",
            "MENGE": "1.250,50",
            "MEINS": "L",
            "WERKS": "WERKS-DE01",
            "NETWR": "2.500,00"
          },
          audit_history: []
        },
        {
          id: 'act-2',
          source_row_index: 1,
          source_type: 'SAP',
          filename: 'sap_alv_fuels_may.csv',
          scope: 1,
          category: 'Stationary Combustion - Diesel',
          description: 'Diesel combustion at Houston Manufacturing Plant (PO: 4500010201)',
          raw_quantity: '85000.00',
          raw_unit: 'Liters',
          normalized_quantity: '85000.00',
          normalized_unit: 'Liters',
          co2_emissions: '227800.00',
          emission_factor_used: 'EPA Stationary Combustion (2024): 2.68 kg CO2e per Liter of Diesel',
          status: 'SUSPICIOUS',
          validation_errors: ['Extremely high carbon footprint (>100 MT CO2e) detected for a single transaction.'],
          is_edited: false,
          created_at: '2026-05-27T10:05:00Z',
          source_data_json: {
            "EBELN": "4500010201",
            "EBELP": "20",
            "BEDAT": "27.05.2026",
            "MATNR": "MAT-DIESEL",
            "MENGE": "85.000,00",
            "MEINS": "L",
            "WERKS": "WERKS-US01",
            "NETWR": "152.000,00"
          },
          audit_history: []
        },
        {
          id: 'act-3',
          source_row_index: 2,
          source_type: 'SAP',
          filename: 'sap_alv_fuels_may.csv',
          scope: 3,
          category: 'Purchased Goods and Services',
          description: 'Procured Goods: MAT-OFFICE at SAP Plant (WERKS-UNKNOWN) (PO: 4500010202)',
          raw_quantity: '10.00',
          raw_unit: 'ST',
          normalized_quantity: '350.00',
          normalized_unit: 'USD',
          co2_emissions: '297.50',
          emission_factor_used: 'DEFRA Spend-based emissions factor (2024): 0.85 kg CO2e per USD spend',
          status: 'SUSPICIOUS',
          validation_errors: ["Unknown plant code 'WERKS-UNKNOWN'. Facility location could not be verified."],
          is_edited: false,
          created_at: '2026-05-27T10:10:00Z',
          source_data_json: {
            "EBELN": "4500010202",
            "EBELP": "10",
            "BEDAT": "27.05.2026",
            "MATNR": "MAT-OFFICE",
            "MENGE": "10,00",
            "MEINS": "ST",
            "WERKS": "WERKS-UNKNOWN",
            "NETWR": "350,00"
          },
          audit_history: []
        },
        {
          id: 'act-4',
          source_row_index: 0,
          source_type: 'UTILITY',
          filename: 'pge_portal_electric_q1.csv',
          scope: 2,
          category: 'Purchased Electricity',
          description: 'Prorated purchased electricity for Meter M-2094 (Account: 9820492-3) - January 2026 (17 days)',
          raw_quantity: '300.00',
          raw_unit: 'kWh',
          normalized_quantity: '170.00',
          normalized_unit: 'kWh',
          co2_emissions: '34.68',
          emission_factor_used: 'EPA eGRID (2024 CAMX region): 0.204 kg CO2e per kWh',
          status: 'APPROVED',
          validation_errors: [],
          is_edited: false,
          created_at: '2026-01-15T12:00:00Z',
          source_data_json: {
            "account_no": "9820492-3",
            "meter_no": "M-2094",
            "start_date": "2026-01-15",
            "end_date": "2026-02-14",
            "usage_kwh": "300.00",
            "charges": "$90.00",
            "tariff": "E-19",
            "proration_days": 17,
            "proration_month": "January 2026",
            "split_usage": 170
          },
          approved_by: 'analyst@breatheesg.com',
          approved_at: '2026-05-27T11:00:00Z',
          audit_history: [
            {
              user: 'analyst@breatheesg.com',
              action: 'APPROVE',
              changes: { status: { old: 'PENDING_REVIEW', new: 'APPROVED' } },
              comment: 'Verified meter alignment and signed off.',
              timestamp: '2026-05-27T11:00:00Z'
            }
          ]
        },
        {
          id: 'act-5',
          source_row_index: 0,
          source_type: 'UTILITY',
          filename: 'pge_portal_electric_q1.csv',
          scope: 2,
          category: 'Purchased Electricity',
          description: 'Prorated purchased electricity for Meter M-2094 (Account: 9820492-3) - February 2026 (13 days)',
          raw_quantity: '300.00',
          raw_unit: 'kWh',
          normalized_quantity: '130.00',
          normalized_unit: 'kWh',
          co2_emissions: '26.52',
          emission_factor_used: 'EPA eGRID (2024 CAMX region): 0.204 kg CO2e per kWh',
          status: 'PENDING_REVIEW',
          validation_errors: [],
          is_edited: false,
          created_at: '2026-02-15T12:00:00Z',
          source_data_json: {
            "account_no": "9820492-3",
            "meter_no": "M-2094",
            "start_date": "2026-01-15",
            "end_date": "2026-02-14",
            "usage_kwh": "300.00",
            "charges": "$90.00",
            "tariff": "E-19",
            "proration_days": 13,
            "proration_month": "February 2026",
            "split_usage": 130
          },
          audit_history: []
        },
        {
          id: 'act-6',
          source_row_index: 0,
          source_type: 'TRAVEL',
          filename: 'Simulated API Pull (Concur)',
          scope: 3,
          category: 'Business Travel - Flights',
          description: 'Flight segment UA402: SFO to JFK (Business Class) - Distance: 4151.78 km (Estimated via Haversine calculation (SFO -> JFK))',
          raw_quantity: '4151.78',
          raw_unit: 'km',
          normalized_quantity: '4151.78',
          normalized_unit: 'pkm',
          co2_emissions: '1785.26',
          emission_factor_used: 'DEFRA Business Travel (2024 Air - Business): 0.43 kg CO2e per passenger-kilometer',
          status: 'PENDING_REVIEW',
          validation_errors: [],
          is_edited: false,
          created_at: '2026-05-10T00:00:00Z',
          source_data_json: {
            "type": "AIR",
            "date": "2026-05-10",
            "flight_number": "UA402",
            "departure_airport": "SFO",
            "arrival_airport": "JFK",
            "cabin_class": "Business",
            "distance_km": null
          },
          audit_history: []
        },
        {
          id: 'act-7',
          source_row_index: 3,
          source_type: 'TRAVEL',
          filename: 'Simulated API Pull (Concur)',
          scope: 3,
          category: 'Business Travel - Hotels',
          description: 'Hotel accommodation: Hilton Times Square in New York, US (4 room-nights)',
          raw_quantity: '4.00',
          raw_unit: 'nights',
          normalized_quantity: '4.00',
          normalized_unit: 'room-nights',
          co2_emissions: '81.60',
          emission_factor_used: 'DEFRA Business Travel (2024 Hotel - US): 20.4 kg CO2e per room-night',
          status: 'PENDING_REVIEW',
          validation_errors: [],
          is_edited: false,
          created_at: '2026-05-10T00:00:00Z',
          source_data_json: {
            "type": "HOTEL",
            "date": "2026-05-10",
            "hotel_name": "Hilton Times Square",
            "room_nights": null,
            "check_in": "2026-05-10",
            "check_out": "2026-05-14",
            "city": "New York",
            "country_code": "US"
          },
          audit_history: []
        }
      ];

      setActivities(mockRows);
      setLoading(false);
    } else {
      // API live calls
      try {
        const metricsRes = await fetch(`${API_BASE}/metrics/?organization=${selectedOrgId}`);
        const metricsData = await metricsRes.json();
        setMetrics(metricsData);

        const jobsRes = await fetch(`${API_BASE}/ingestion-jobs/?organization=${selectedOrgId}`);
        const jobsData = await jobsRes.json();
        setJobs(jobsData);

        // Load activities
        let url = `${API_BASE}/activities/?organization=${selectedOrgId}`;
        if (searchTerm) url += `&search=${searchTerm}`;
        if (scopeFilter) url += `&scope=${scopeFilter}`;
        if (statusFilter) url += `&status=${statusFilter}`;
        
        const actRes = await fetch(url);
        const actData = await actRes.json();
        setActivities(actData);
        setLoading(false);
      } catch (err) {
        console.error('API Error: ', err);
        setLoading(false);
      }
    }
  };

  useEffect(() => {
    if (selectedOrgId) {
      loadDashboardData();
    }
  }, [searchTerm, scopeFilter, statusFilter]);

  const handleRowAction = async (row: ActivityRow, actionType: 'approve' | 'suspicious', commentText?: string) => {
    if (isFallbackMode) {
      // Local updates in offline state
      const updated = activities.map(act => {
        if (act.id === row.id) {
          const oldStatus = act.status;
          const newStatus = actionType === 'approve' ? 'APPROVED' : 'SUSPICIOUS';
          const newHist = {
            user: 'analyst@breatheesg.com',
            action: actionType === 'approve' ? 'APPROVE' : 'FLAG_SUSPICIOUS',
            changes: { status: { old: oldStatus, new: newStatus } },
            comment: commentText || (actionType === 'approve' ? 'Row approved' : 'Flagged as suspicious'),
            timestamp: new Date().toISOString()
          };
          
          return {
            ...act,
            status: newStatus,
            validation_errors: actionType === 'suspicious' && commentText && !act.validation_errors.includes(commentText)
              ? [...act.validation_errors, commentText]
              : act.validation_errors,
            audit_history: [...act.audit_history, newHist]
          };
        }
        return act;
      });
      setActivities(updated);
      
      // Update local KPI statistics
      if (metrics) {
        const approvedCount = updated.filter(a => a.status === 'APPROVED').length;
        const suspiciousCount = updated.filter(a => a.status === 'SUSPICIOUS').length;
        const pendingCount = updated.filter(a => a.status === 'PENDING_REVIEW').length;
        setMetrics({
          ...metrics,
          approved_count: approvedCount,
          suspicious_count: suspiciousCount,
          pending_count: pendingCount
        });
      }
    } else {
      // Live API endpoint trigger
      try {
        const endpoint = actionType === 'approve' ? 'approve' : 'flag_suspicious';
        const res = await fetch(`${API_BASE}/activities/${row.id}/${endpoint}/`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ comment: commentText || 'Signed off.' })
        });
        if (res.ok) {
          loadDashboardData();
        }
      } catch (err) {
        console.error(err);
      }
    }
  };

  const handleBulkApprove = async () => {
    if (selectedRows.length === 0) return;
    if (isFallbackMode) {
      const updated = activities.map(act => {
        if (selectedRows.includes(act.id)) {
          const oldStatus = act.status;
          return {
            ...act,
            status: 'APPROVED',
            audit_history: [
              ...act.audit_history,
              {
                user: 'analyst@breatheesg.com',
                action: 'APPROVE',
                changes: { status: { old: oldStatus, new: 'APPROVED' } },
                comment: 'Bulk analyst sign-off.',
                timestamp: new Date().toISOString()
              }
            ]
          };
        }
        return act;
      });
      setActivities(updated);
      setSelectedRows([]);
      
      if (metrics) {
        const approvedCount = updated.filter(a => a.status === 'APPROVED').length;
        const suspiciousCount = updated.filter(a => a.status === 'SUSPICIOUS').length;
        const pendingCount = updated.filter(a => a.status === 'PENDING_REVIEW').length;
        setMetrics({
          ...metrics,
          approved_count: approvedCount,
          suspicious_count: suspiciousCount,
          pending_count: pendingCount
        });
      }
    } else {
      try {
        const res = await fetch(`${API_BASE}/activities/bulk_approve/`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ids: selectedRows, comment: 'Bulk signed off by analyst.' })
        });
        if (res.ok) {
          setSelectedRows([]);
          loadDashboardData();
        }
      } catch (err) {
        console.error(err);
      }
    }
  };

  // Row Edit Submissions
  const openEditModal = (row: ActivityRow) => {
    setActiveRow(row);
    setEditQty(row.raw_quantity);
    setEditStatus(row.status);
    setEditComment('');
    setIsEditModalOpen(true);
  };

  const submitRowEdit = async () => {
    if (!activeRow) return;
    setIsRecalculating(true);
    
    if (isFallbackMode) {
      const updated = activities.map(act => {
        if (act.id === activeRow.id) {
          const oldRaw = parseFloat(act.raw_quantity);
          const newRaw = parseFloat(editQty);
          const changes: any = {};
          let newNormalized = parseFloat(act.normalized_quantity);
          let newEmissions = parseFloat(act.co2_emissions);

          if (oldRaw !== newRaw) {
            changes.raw_quantity = { old: oldRaw, new: newRaw };
            const ratio = oldRaw > 0 ? parseFloat(act.normalized_quantity) / oldRaw : 1.0;
            newNormalized = newRaw * ratio;
            changes.normalized_quantity = { old: parseFloat(act.normalized_quantity), new: newNormalized };

            const factor = parseFloat(act.normalized_quantity) > 0 ? parseFloat(act.co2_emissions) / parseFloat(act.normalized_quantity) : 0.0;
            newEmissions = newNormalized * factor;
            changes.co2_emissions = { old: parseFloat(act.co2_emissions), new: newEmissions };
          }

          if (act.status !== editStatus) {
            changes.status = { old: act.status, new: editStatus };
          }

          const auditRec = {
            user: 'analyst@breatheesg.com',
            action: 'EDIT',
            changes: changes,
            comment: editComment || 'Adjusted raw volume manually.',
            timestamp: new Date().toISOString()
          };

          return {
            ...act,
            raw_quantity: newRaw.toFixed(2),
            normalized_quantity: newNormalized.toFixed(2),
            co2_emissions: newEmissions.toFixed(2),
            status: editStatus,
            is_edited: true,
            audit_history: [...act.audit_history, auditRec]
          };
        }
        return act;
      });

      setActivities(updated);
      setIsEditModalOpen(false);
      setIsRecalculating(false);
      
      // recalculate global metric totals
      if (metrics) {
        const total = updated.reduce((acc, a) => acc + parseFloat(a.co2_emissions), 0) / 1000.0;
        const approvedCount = updated.filter(a => a.status === 'APPROVED').length;
        const suspiciousCount = updated.filter(a => a.status === 'SUSPICIOUS').length;
        const pendingCount = updated.filter(a => a.status === 'PENDING_REVIEW').length;
        setMetrics({
          ...metrics,
          total_emissions_t: total,
          approved_count: approvedCount,
          suspicious_count: suspiciousCount,
          pending_count: pendingCount
        });
      }
    } else {
      try {
        const res = await fetch(`${API_BASE}/activities/${activeRow.id}/`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            raw_quantity: editQty,
            status: editStatus,
            comment: editComment || 'Sustainability audit correction.'
          })
        });
        if (res.ok) {
          setIsEditModalOpen(false);
          setIsRecalculating(false);
          loadDashboardData();
        }
      } catch (err) {
        console.error(err);
        setIsRecalculating(false);
      }
    }
  };

  // Inspect Raw Source Payload
  const inspectRawData = (row: ActivityRow) => {
    setRawPayload(row.source_data_json);
    setIsRawModalOpen(true);
  };

  // File Upload Ingestion
  const handleUploadSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (uploadSource !== 'TRAVEL' && !uploadFile) {
      alert('Please select a file to ingest.');
      return;
    }

    setIsIngesting(true);
    setTerminalLogs([]);
    addLog(`Initiating ${uploadSource} Ingestion Pipeline...`, 'info');

    if (isFallbackMode) {
      // Simulate pipeline console logs locally
      setTimeout(() => {
        addLog(`Opening upload connection...`, 'info');
      }, 300);
      
      setTimeout(() => {
        if (uploadSource === 'SAP') {
          addLog(`Scanning file headers: identified 8 Technical SAP columns.`, 'info');
          addLog(`Header MATCH: 'Bestellmenge' mapped to quantity, 'Bestelleinheit' to unit.`, 'success');
          addLog(`Header MATCH: 'Werk' mapped to SAP plant check lookup.`, 'success');
          addLog(`Row 0: Quantity [1,250.50 L], Date [27.05.2026], Plant [WERKS-DE01] -> MATCHED to Munich logistics center.`, 'info');
          addLog(`Row 1: Quantity [85,000.00 L], Date [27.05.2026], Plant [WERKS-US01] -> Outlier detected (>80k liters). Flagged Suspicious.`, 'error');
          addLog(`Row 2: Material [MAT-OFFICE], Date [27.05.2026], Plant [WERKS-UNKNOWN] -> Plant not found in lookup directory. Flagged Suspicious.`, 'error');
          addLog(`Normalization complete. Scope 1 and Scope 3 entities successfully ingested.`, 'success');
        } else if (uploadSource === 'UTILITY') {
          addLog(`PG&E portal export scanner active.`, 'info');
          addLog(`Billing Range Identified: 15-Jan-2026 to 14-Feb-2026 (30 days).`, 'info');
          addLog(`Prorating billing cycle: 17 days to Jan 2026 (170.0 kWh), 13 days to Feb 2026 (130.0 kWh).`, 'info');
          addLog(`Grid lookup: California (CAMX region) grid factor [0.204 kgCO2e/kWh] applied.`, 'success');
          addLog(`Utility database overlap audit completed. No overlaps found.`, 'success');
        } else {
          addLog(`Establishing REST API handshake with Concur travel gateway...`, 'info');
          addLog(`API Handshake Status: 200 OK.`, 'success');
          addLog(`Pulling travel segments: retrieved 3 Flights, 2 Hotels, 2 Ground bookings.`, 'info');
          addLog(`Segment 1 (Flight UA402): Missing distance field. Launching Haversine coordinate fallback solver...`, 'info');
          addLog(`Haversine coordinates matched: SFO (37.619, -122.375) -> JFK (40.640, -73.778) => 4,151.78 km estimated.`, 'success');
          addLog(`Segment 2 (Hotel Hilton): Calculated 4 room-nights between 10-May and 14-May.`, 'info');
          addLog(`Segment 3 (Taxi Uber DE): Calculated spend-based carbon mapping at $45.50 USD.`, 'info');
          addLog(`Concur ingestion pipeline finalized successfully.`, 'success');
        }
      }, 800);

      setTimeout(() => {
        setIsIngesting(false);
        addLog(`Job execution complete. Successfully imported data entries into analyst queue.`, 'success');
        
        // Reload mock database
        loadDashboardData();
        setActiveTab('review');
      }, 2500);

    } else {
      // Live API post
      try {
        const formData = new FormData();
        formData.append('organization', selectedOrgId);
        formData.append('source_type', uploadSource);
        if (uploadFile) {
          formData.append('file', uploadFile);
        }

        const res = await fetch(`${API_BASE}/ingest/`, {
          method: 'POST',
          body: formData
        });
        const data = await res.json();
        
        if (res.ok) {
          addLog(`Uploaded file: ${uploadFile?.name || 'Simulated Concur API'}`, 'info');
          addLog(`Server responded with 200 OK`, 'success');
          addLog(`Job Status: ${data.status}`, 'success');
          addLog(`Details: ${data.summary}`, 'success');
          addLog(`Successfully parsed and normalized ${data.rows_parsed} records!`, 'success');
          
          setIsIngesting(false);
          setUploadFile(null);
          loadDashboardData();
          setTimeout(() => setActiveTab('review'), 1000);
        } else {
          addLog(`Server returned error: ${data.error}`, 'error');
          setIsIngesting(false);
        }
      } catch (err: any) {
        addLog(`Pipeline execution failed: ${err.message}`, 'error');
        setIsIngesting(false);
      }
    }
  };

  // Toggle row selection
  const selectRowToggle = (id: string) => {
    setSelectedRows(prev => 
      prev.includes(id) ? prev.filter(r => r !== id) : [...prev, id]
    );
  };

  const selectAllToggle = () => {
    if (selectedRows.length === activities.length) {
      setSelectedRows([]);
    } else {
      setSelectedRows(activities.map(a => a.id));
    }
  };


  // Calculate live emissions preview in Row Editor
  const getRecalculatedEmissions = () => {
    if (!activeRow) return 0;
    const currentRaw = parseFloat(editQty) || 0;
    const oldRaw = parseFloat(activeRow.raw_quantity);
    if (oldRaw === 0) return 0;
    
    const ratio = parseFloat(activeRow.normalized_quantity) / oldRaw;
    const newNorm = currentRaw * ratio;
    const factor = parseFloat(activeRow.co2_emissions) / parseFloat(activeRow.normalized_quantity);
    return newNorm * factor;
  };

  return (
    <div className="app-container">
      
      {/* SIDEBAR PANEL */}
      <aside className="sidebar">
        <div className="logo-container">
          <div className="logo-icon">
            <Activity size={20} color="#ffffff" />
          </div>
          <span className="logo-text">Breathe ESG</span>
        </div>

        {/* Multitenancy Client Selector */}
        <div className="org-selector-container">
          <label className="org-selector-label">Sustainability Client</label>
          <select 
            className="org-select"
            value={selectedOrgId}
            onChange={(e) => setSelectedOrgId(e.target.value)}
          >
            {organizations.map(o => (
              <option key={o.id} value={o.id}>{o.name}</option>
            ))}
          </select>
        </div>

        <nav style={{ flexGrow: 1 }}>
          <ul className="nav-menu">
            <li 
              className={`nav-item ${activeTab === 'dashboard' ? 'active' : ''}`}
              onClick={() => setActiveTab('dashboard')}
            >
              <LayoutDashboard className="nav-icon" />
              <span>Dashboard Overview</span>
            </li>
            <li 
              className={`nav-item ${activeTab === 'review' ? 'active' : ''}`}
              onClick={() => setActiveTab('review')}
            >
              <CheckSquare className="nav-icon" />
              <span>Audit & Review Table</span>
            </li>
            <li 
              className={`nav-item ${activeTab === 'ingest' ? 'active' : ''}`}
              onClick={() => setActiveTab('ingest')}
            >
              <UploadCloud className="nav-icon" />
              <span>Data Ingest Engine</span>
            </li>
          </ul>
        </nav>

        <div className="sidebar-footer">
          <div className="analyst-avatar">SA</div>
          <div className="analyst-info">
            <span className="analyst-name">Sabiha Anjum</span>
            <span className="analyst-role">ESG Lead Auditor</span>
          </div>
        </div>
      </aside>

      {/* MAIN VIEW CONTENT CONTAINER */}
      <main className="main-content">
        
        {/* VIEW 1: DASHBOARD OVERVIEW */}
        {activeTab === 'dashboard' && (
          <div className="dashboard-grid">
            <div className="page-header">
              <div className="page-title-desc">
                <h1 className="page-title">Emissions Summary Dashboard</h1>
                <p className="page-desc">Carbon activity accounting statistics and audit compliance review.</p>
              </div>
              <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                {loading && <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>Refreshing ledger...</span>}
                <span className={`badge ${isFallbackMode ? 'badge-warning' : 'badge-success'}`}>
                  {isFallbackMode ? 'Simulated Offline Mode' : 'Connected to Django Backend'}
                </span>
              </div>
            </div>

            {/* Glowing KPIs Cards Grid */}
            <div className="metrics-row">
              <div className="metric-card">
                <div className="metric-header">
                  <span className="metric-title">Total Emissions</span>
                  <div className="metric-icon-wrap"><Globe size={16} /></div>
                </div>
                <div className="metric-value">
                  {metrics ? metrics.total_emissions_t.toFixed(2) : '0.00'}
                </div>
                <span className="metric-sub">Metric Tons of CO2e Ingested</span>
              </div>

              <div className="metric-card alert-card">
                <div className="metric-header">
                  <span className="metric-title">Suspicious Anomalies</span>
                  <div className="metric-icon-wrap" style={{color: '#f59e0b'}}><AlertTriangle size={16} /></div>
                </div>
                <div className="metric-value" style={{color: '#fbbf24'}}>
                  {metrics ? metrics.suspicious_count : 0}
                </div>
                <span className="metric-sub">Flagged Data Rows Requiring Audit</span>
              </div>

              <div className="metric-card">
                <div className="metric-header">
                  <span className="metric-title">Pending Auditing</span>
                  <div className="metric-icon-wrap" style={{color: '#3b82f6'}}><Clock size={16} /></div>
                </div>
                <div className="metric-value" style={{color: '#60a5fa'}}>
                  {metrics ? metrics.pending_count : 0}
                </div>
                <span className="metric-sub">Rows Remaining in Analyst Queue</span>
              </div>

              <div className="metric-card approved-card">
                <div className="metric-header">
                  <span className="metric-title">Compliance Approved</span>
                  <div className="metric-icon-wrap" style={{color: '#10b981'}}><CheckCircle size={16} /></div>
                </div>
                <div className="metric-value" style={{color: '#34d399'}}>
                  {metrics ? metrics.approved_count : 0}
                </div>
                <span className="metric-sub">Rows Locked for Audit Verification</span>
              </div>
            </div>

            {/* Scope Bar Distributions & Category Breakdown */}
            <div className="breakdown-row">
              <div className="glass-panel">
                <div className="panel-header">
                  <h3 className="panel-title">Scope 1 / Scope 2 / Scope 3 Categorization</h3>
                  <Award size={18} className="text-secondary" />
                </div>
                <div className="scope-bars-container">
                  <div className="scope-bar-item">
                    <div className="scope-bar-labels">
                      <span className="scope-bar-name">Scope 1 (Direct Fuel Combustion)</span>
                      <span className="scope-bar-val">
                        {metrics ? metrics.scope_breakdown_t['Scope 1']?.toFixed(2) : '0.00'} MT
                      </span>
                    </div>
                    <div className="scope-progress-bg">
                      <div 
                        className="scope-progress-fill scope-fill-1" 
                        style={{ width: `${metrics ? Math.min(100, (metrics.scope_breakdown_t['Scope 1'] / metrics.total_emissions_t) * 100) : 0}%` }}
                      ></div>
                    </div>
                  </div>

                  <div className="scope-bar-item">
                    <div className="scope-bar-labels">
                      <span className="scope-bar-name">Scope 2 (Indirect Electricity Consumption)</span>
                      <span className="scope-bar-val">
                        {metrics ? metrics.scope_breakdown_t['Scope 2']?.toFixed(2) : '0.00'} MT
                      </span>
                    </div>
                    <div className="scope-progress-bg">
                      <div 
                        className="scope-progress-fill scope-fill-2" 
                        style={{ width: `${metrics ? Math.min(100, (metrics.scope_breakdown_t['Scope 2'] / metrics.total_emissions_t) * 100) : 0}%` }}
                      ></div>
                    </div>
                  </div>

                  <div className="scope-bar-item">
                    <div className="scope-bar-labels">
                      <span className="scope-bar-name">Scope 3 (Indirect Business Travel & Procurement)</span>
                      <span className="scope-bar-val">
                        {metrics ? metrics.scope_breakdown_t['Scope 3']?.toFixed(2) : '0.00'} MT
                      </span>
                    </div>
                    <div className="scope-progress-bg">
                      <div 
                        className="scope-progress-fill scope-fill-3" 
                        style={{ width: `${metrics ? Math.min(100, (metrics.scope_breakdown_t['Scope 3'] / metrics.total_emissions_t) * 100) : 0}%` }}
                      ></div>
                    </div>
                  </div>
                </div>

                <div style={{ marginTop: '24px', borderTop: '1px solid rgba(255,255,255,0.05)', paddingTop: '16px' }}>
                  <h4 style={{ fontSize: '0.9rem', color: 'var(--text-secondary)', marginBottom: '12px' }}>Carbon Audit Overview Progress</h4>
                  <div style={{ display: 'flex', gap: '24px' }}>
                    <div>
                      <span style={{ fontSize: '1.25rem', fontWeight: 700, color: 'var(--color-approved)' }}>
                        {metrics && (metrics.approved_count + metrics.pending_count + metrics.suspicious_count) > 0
                          ? ((metrics.approved_count / (metrics.approved_count + metrics.pending_count + metrics.suspicious_count)) * 100).toFixed(0)
                          : 0}%
                      </span>
                      <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)', display: 'block' }}>Compliance Approved</span>
                    </div>
                    <div>
                      <span style={{ fontSize: '1.25rem', fontWeight: 700, color: 'var(--color-suspicious)' }}>
                        {metrics && (metrics.approved_count + metrics.pending_count + metrics.suspicious_count) > 0
                          ? ((metrics.suspicious_count / (metrics.approved_count + metrics.pending_count + metrics.suspicious_count)) * 100).toFixed(0)
                          : 0}%
                      </span>
                      <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)', display: 'block' }}>Suspicious Anomalies</span>
                    </div>
                  </div>
                </div>
              </div>

              <div className="glass-panel">
                <div className="panel-header">
                  <h3 className="panel-title">Emissions by Source Category</h3>
                  <TrendingUp size={18} className="text-secondary" />
                </div>
                <div className="category-list">
                  {metrics?.category_breakdown.map((c, i) => (
                    <div className="category-item" key={i}>
                      <div className="category-info">
                        <span className="category-name">{c.category}</span>
                        <span className="category-count">{c.count} line transactions</span>
                      </div>
                      <div className="category-val">
                        <div>{c.emissions_t.toFixed(2)} MT</div>
                        <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>CO2e</div>
                      </div>
                    </div>
                  ))}
                  {(!metrics || metrics.category_breakdown.length === 0) && (
                    <div style={{ padding: '24px', textAlign: 'center', color: 'var(--text-muted)' }}>No carbon records loaded.</div>
                  )}
                </div>
              </div>
            </div>

            {/* Recent Ingestion History */}
            <div className="glass-panel">
              <div className="panel-header">
                <h3 className="panel-title">Ingested Data Source Jobs</h3>
                <Clock size={18} className="text-secondary" />
              </div>
              <div className="jobs-list">
                <div className="job-row" style={{ fontWeight: 600, borderBottom: '1px solid rgba(255,255,255,0.05)', backgroundColor: 'transparent' }}>
                  <span>Source</span>
                  <span>Pipeline Detail Summary</span>
                  <span>Ingested On</span>
                  <span>Ingest Volume</span>
                  <span>Job Status</span>
                </div>
                {jobs.map((j) => (
                  <div className="job-row" key={j.id}>
                    <div>
                      <span className={`badge ${
                        j.source_type === 'SAP' ? 'badge-scope-1' : j.source_type === 'UTILITY' ? 'badge-scope-2' : 'badge-scope-3'
                      }`}>{j.source_type}</span>
                    </div>
                    <div style={{ color: 'var(--text-primary)' }}>{j.raw_data_summary}</div>
                    <div style={{ color: 'var(--text-secondary)' }}>{new Date(j.created_at).toLocaleString()}</div>
                    <div style={{ fontWeight: 'bold' }}>{j.activities_count} rows</div>
                    <div>
                      <span className={`badge ${j.status === 'SUCCESS' ? 'badge-success' : 'badge-failed'}`}>{j.status}</span>
                    </div>
                  </div>
                ))}
                {jobs.length === 0 && (
                  <div style={{ padding: '24px', textAlign: 'center', color: 'var(--text-muted)' }}>No data ingestion pipeline run history.</div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* VIEW 2: COMPREHENSIVE DATA TABLE COMPLIANCE AUDITING */}
        {activeTab === 'review' && (
          <div className="dashboard-grid" style={{ animation: 'slideUp 0.3s ease-out' }}>
            <div className="page-header" style={{ marginBottom: '16px' }}>
              <div className="page-title-desc">
                <h1 className="page-title">Compliance Review Table</h1>
                <p className="page-desc">Carbon activity row-by-row auditor inspection, adjustments, and sign-offs.</p>
              </div>
              
              <div style={{ display: 'flex', gap: '12px' }}>
                {selectedRows.length > 0 && (
                  <button 
                    className="btn btn-success"
                    onClick={handleBulkApprove}
                  >
                    <CheckCircle size={16} />
                    <span>Approve Selected ({selectedRows.length})</span>
                  </button>
                )}
              </div>
            </div>

            {/* Advanced Filters and Search Controls */}
            <div className="controls-container">
              <div className="search-wrap">
                <Search className="search-icon-svg" />
                <input 
                  type="text" 
                  className="search-input" 
                  placeholder="Search description, categories, transactions..." 
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                />
              </div>

              <div className="filters-wrap">
                <select 
                  className="filter-select"
                  value={scopeFilter}
                  onChange={(e) => setScopeFilter(e.target.value)}
                >
                  <option value="">All Scopes</option>
                  <option value="1">Scope 1 (Direct)</option>
                  <option value="2">Scope 2 (Electricity)</option>
                  <option value="3">Scope 3 (Indirect)</option>
                </select>

                <select 
                  className="filter-select"
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                >
                  <option value="">All Statuses</option>
                  <option value="PENDING_REVIEW">Pending Review</option>
                  <option value="SUSPICIOUS">Suspicious</option>
                  <option value="APPROVED">Approved</option>
                </select>

                <button 
                  className="btn btn-secondary" 
                  onClick={() => { setSearchTerm(''); setScopeFilter(''); setStatusFilter(''); }}
                >
                  Clear Filters
                </button>
              </div>
            </div>

            {/* Carbon Auditor Main Data Grid Table */}
            <div className="table-container">
              <table className="data-table">
                <thead>
                  <tr>
                    <th style={{ width: '40px', textAlign: 'center' }}>
                      <input 
                        type="checkbox"
                        checked={activities.length > 0 && selectedRows.length === activities.length}
                        onChange={selectAllToggle}
                      />
                    </th>
                    <th>Source Type</th>
                    <th>Scope</th>
                    <th>Emissions Category</th>
                    <th>Activity Detail / Location</th>
                    <th style={{ textAlign: 'right' }}>Raw Ingested</th>
                    <th style={{ textAlign: 'right' }}>Normalized (Metric Tons)</th>
                    <th>Carbon Footprint (kg CO2e)</th>
                    <th>Status</th>
                    <th style={{ textAlign: 'center' }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {activities.map((row) => {
                    const emissionsKg = parseFloat(row.co2_emissions);
                    const isSuspicious = row.status === 'SUSPICIOUS';
                    
                    return (
                      <tr key={row.id} className={isSuspicious ? 'row-suspicious' : ''}>
                        <td style={{ textAlign: 'center' }}>
                          <input 
                            type="checkbox"
                            checked={selectedRows.includes(row.id)}
                            onChange={() => selectRowToggle(row.id)}
                            disabled={row.status === 'APPROVED'}
                          />
                        </td>
                        <td>
                          <div className="source-cell-info">
                            <span className="source-main">{row.source_type}</span>
                            <span className="source-sub" title={row.filename}>{row.filename}</span>
                          </div>
                        </td>
                        <td>
                          <span className={`badge badge-scope-${row.scope}`}>
                            Scope {row.scope}
                          </span>
                        </td>
                        <td style={{ fontWeight: '500' }}>{row.category}</td>
                        <td>
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                            <span style={{ fontSize: '0.85rem' }}>{row.description}</span>
                            {row.validation_errors.map((err, i) => (
                              <div key={i} className="warning-indicator">
                                <AlertTriangle className="warning-icon" />
                                <span>{err}</span>
                              </div>
                            ))}
                            {row.is_edited && (
                              <span style={{ fontSize: '0.7rem', color: 'var(--color-secondary)', fontWeight: 600 }}>
                                * Manually Adjusted by Sustainability Analyst
                              </span>
                            )}
                          </div>
                        </td>
                        <td style={{ textAlign: 'right', fontWeight: 'bold' }}>
                          {parseFloat(row.raw_quantity).toLocaleString(undefined, { minimumFractionDigits: 2 })} {row.raw_unit}
                        </td>
                        <td style={{ textAlign: 'right', fontWeight: '500' }}>
                          {parseFloat(row.normalized_quantity).toLocaleString(undefined, { minimumFractionDigits: 2 })} {row.normalized_unit}
                        </td>
                        <td style={{ color: 'var(--text-primary)', fontWeight: 'bold' }}>
                          {emissionsKg.toLocaleString(undefined, { maximumFractionDigits: 2 })} kgCO2e
                        </td>
                        <td>
                          <span className={`badge ${
                            row.status === 'APPROVED' ? 'badge-success' : row.status === 'SUSPICIOUS' ? 'badge-warning' : 'badge-pending'
                          }`}>
                            {row.status === 'PENDING_REVIEW' ? 'Pending Review' : row.status}
                          </span>
                        </td>
                        <td>
                          <div className="action-buttons-wrap">
                            <button 
                              className="action-btn-circle btn-approve"
                              title="Sign Off & Lock Row"
                              onClick={() => handleRowAction(row, 'approve')}
                              disabled={row.status === 'APPROVED'}
                            >
                              <CheckCircle size={14} />
                            </button>
                            <button 
                              className="action-btn-circle btn-edit"
                              title="Edit & Recalculate"
                              onClick={() => openEditModal(row)}
                              disabled={row.status === 'APPROVED'}
                            >
                              <Edit3 size={14} />
                            </button>
                            <button 
                              className="action-btn-circle btn-flag"
                              title="Flag as Suspicious"
                              onClick={() => {
                                const comment = prompt("Provide reason for flagging this carbon record:");
                                if (comment) handleRowAction(row, 'suspicious', comment);
                              }}
                              disabled={row.status === 'APPROVED'}
                            >
                              <AlertTriangle size={14} />
                            </button>
                            <button 
                              className="action-btn-circle"
                              title="Inspect Raw Ingest Source"
                              onClick={() => inspectRawData(row)}
                            >
                              <Eye size={14} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  {activities.length === 0 && (
                    <tr>
                      <td colSpan={10} style={{ textAlign: 'center', padding: '32px', color: 'var(--text-muted)' }}>
                        No carbon activity records matched current filters. Run a data ingestion first.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* VIEW 3: SYSTEM DATA INGESTION GATEWAY */}
        {activeTab === 'ingest' && (
          <div className="dashboard-grid" style={{ animation: 'slideUp 0.3s ease-out' }}>
            <div className="page-header" style={{ marginBottom: '16px' }}>
              <div className="page-title-desc">
                <h1 className="page-title">ESG Data Ingestion Engine</h1>
                <p className="page-desc">Ingest enterprise raw files or execute live simulated travel API triggers to normalize carbon records.</p>
              </div>
            </div>

            <div className="breakdown-row">
              <div className="glass-panel">
                <div className="panel-header">
                  <h3 className="panel-title">Select Data Source Stream</h3>
                </div>

                <form onSubmit={handleUploadSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
                  <div className="form-group">
                    <label className="form-label">Data Ingest Channel</label>
                    <div style={{ display: 'flex', gap: '12px' }}>
                      <label className={`btn btn-secondary ${uploadSource === 'SAP' ? 'active' : ''}`} style={{ flexGrow: 1, justifyContent: 'center', border: uploadSource === 'SAP' ? '1px solid var(--color-primary)' : '1px solid transparent' }}>
                        <input 
                          type="radio" 
                          name="source" 
                          value="SAP" 
                          checked={uploadSource === 'SAP'} 
                          onChange={() => setUploadSource('SAP')} 
                          style={{ display: 'none' }}
                        />
                        <span>SAP ERP flat-file</span>
                      </label>

                      <label className={`btn btn-secondary ${uploadSource === 'UTILITY' ? 'active' : ''}`} style={{ flexGrow: 1, justifyContent: 'center', border: uploadSource === 'UTILITY' ? '1px solid var(--color-primary)' : '1px solid transparent' }}>
                        <input 
                          type="radio" 
                          name="source" 
                          value="UTILITY" 
                          checked={uploadSource === 'UTILITY'} 
                          onChange={() => setUploadSource('UTILITY')} 
                          style={{ display: 'none' }}
                        />
                        <span>PGE Electricity Portal</span>
                      </label>

                      <label className={`btn btn-secondary ${uploadSource === 'TRAVEL' ? 'active' : ''}`} style={{ flexGrow: 1, justifyContent: 'center', border: uploadSource === 'TRAVEL' ? '1px solid var(--color-primary)' : '1px solid transparent' }}>
                        <input 
                          type="radio" 
                          name="source" 
                          value="TRAVEL" 
                          checked={uploadSource === 'TRAVEL'} 
                          onChange={() => setUploadSource('TRAVEL')} 
                          style={{ display: 'none' }}
                        />
                        <span>Concur API Pull</span>
                      </label>
                    </div>
                  </div>

                  {uploadSource !== 'TRAVEL' ? (
                    <div className="form-group">
                      <label className="form-label">Upload Flat-File Export (CSV)</label>
                      <div className="dropzone-container" onClick={() => document.getElementById('file-upload-input')?.click()}>
                        <UploadCloud className="upload-icon" />
                        <div>
                          <p style={{ fontWeight: 600, fontSize: '0.95rem', marginBottom: '4px' }}>
                            {uploadFile ? uploadFile.name : 'Click to select CSV export file'}
                          </p>
                          <p style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                            {uploadSource === 'SAP' 
                              ? 'Supports German ALV CSV tables with Belegdatum, Bestellmenge'
                              : 'Supports PG&E Green Button portal billing files'
                            }
                          </p>
                        </div>
                        <input 
                          id="file-upload-input" 
                          type="file" 
                          accept=".csv"
                          onChange={(e) => setUploadFile(e.target.files ? e.target.files[0] : null)}
                          style={{ display: 'none' }}
                        />
                      </div>
                    </div>
                  ) : (
                    <div className="form-group">
                      <label className="form-label">Travel platform integration credentials</label>
                      <div className="form-control-static" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <Building size={16} />
                        <span>SAP Concur Travel Gateway: ACTIVE (Production API Proxy)</span>
                      </div>
                    </div>
                  )}

                  <button 
                    type="submit" 
                    className="btn btn-primary"
                    style={{ width: '100%', padding: '14px', justifyContent: 'center' }}
                    disabled={isIngesting}
                  >
                    {isIngesting ? 'Executing Pipeline...' : uploadSource === 'TRAVEL' ? 'Trigger Live API Pull' : 'Upload and Ingest File'}
                  </button>
                </form>

                {/* Templates download to assist audit reviewer */}
                <div style={{ marginTop: '24px', background: 'rgba(255,255,255,0.01)', border: '1px solid rgba(255,255,255,0.03)', borderRadius: '8px', padding: '16px' }}>
                  <h4 style={{ fontSize: '0.85rem', fontWeight: 600, marginBottom: '8px', display: 'flex', alignItems: 'center', gap: '6px' }}><FileText size={14} /> Download Sample Audit Templates</h4>
                  <p style={{ fontSize: '0.8rem', color: 'var(--text-muted)', marginBottom: '12px' }}>Test the parser with realistic raw corporate files matching actual enterprise outputs:</p>
                  <div style={{ display: 'flex', gap: '8px' }}>
                    <button className="raw-inspect-btn" onClick={() => {
                      const csvContent = "Einkaufsbelegnummer;Positionsnummer;Belegdatum;Materialnummer;Bestellmenge;Bestelleinheit;Werk;Netto-Wert\n4500010201;10;27.05.2026;MAT-DIESEL;1.250,50;L;WERKS-DE01;2.500,00\n4500010201;20;27.05.2026;MAT-DIESEL;85.000,00;L;WERKS-US01;152.000,00\n4500010202;10;27.05.2026;MAT-OFFICE;10,00;ST;WERKS-UNKNOWN;350,00";
                      const blob = new Blob([csvContent], { type: 'text/csv' });
                      const url = URL.createObjectURL(blob);
                      const a = document.createElement('a');
                      a.href = url;
                      a.download = 'sap_alv_fuels_may.csv';
                      a.click();
                    }}>sap_alv_fuels_may.csv</button>
                    <span style={{color: 'var(--text-muted)'}}>|</span>
                    <button className="raw-inspect-btn" onClick={() => {
                      const csvContent = "Account Number,Meter Number,Start Date,End Date,Usage (kWh),Amount ($),Tariff\n9820492-3,M-2094,2026-01-15,2026-02-14,300.00,90.00,E-19";
                      const blob = new Blob([csvContent], { type: 'text/csv' });
                      const url = URL.createObjectURL(blob);
                      const a = document.createElement('a');
                      a.href = url;
                      a.download = 'pge_portal_electric_q1.csv';
                      a.click();
                    }}>pge_portal_electric_q1.csv</button>
                  </div>
                </div>
              </div>

              {/* Real-time system pipeline console outputs */}
              <div className="glass-panel" style={{ display: 'flex', flexDirection: 'column' }}>
                <div className="panel-header">
                  <h3 className="panel-title" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <Terminal size={18} />
                    <span>Real-time Ingest logs terminal</span>
                  </h3>
                </div>
                <div style={{ flexGrow: 1, display: 'flex', flexDirection: 'column' }}>
                  <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginBottom: '8px' }}>Monitors the parser calculations, distance logic fallbacks, and proration operations:</p>
                  <div className="log-console">
                    {terminalLogs.map((log, index) => {
                      let type = 'info';
                      if (log.includes('SUCCESS') || log.includes('MATCH')) type = 'success';
                      if (log.includes('ERROR') || log.includes('Outlier') || log.includes('not found')) type = 'error';
                      return (
                        <div className={`log-line ${type}`} key={index}>
                          {log}
                        </div>
                      );
                    })}
                    {terminalLogs.length === 0 && (
                      <div style={{ color: 'var(--text-muted)', textAlign: 'center', paddingTop: '64px' }}>
                        Console ready. Run an ingestion job to inspect parsing parameters.
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

      </main>

      {/* MODAL 1: ROW COMPLIANCE INSPECTOR AND EDIT FORM */}
      {isEditModalOpen && activeRow && (
        <div className="modal-overlay">
          <div className="modal-content">
            <div className="modal-header">
              <h3 className="panel-title">Audit Adjustments & Recalculate</h3>
              <button className="action-btn-circle" onClick={() => setIsEditModalOpen(false)}>
                <X size={16} />
              </button>
            </div>
            
            <div className="modal-body">
              <div className="recalc-preview">
                <div className="recalc-row">
                  <span>Carbon Category:</span>
                  <span className="recalc-val">{activeRow.category}</span>
                </div>
                <div className="recalc-row">
                  <span>Original Carbon Factor:</span>
                  <span className="recalc-val" style={{fontSize: '0.75rem'}}>{activeRow.emission_factor_used}</span>
                </div>
              </div>

              {activeRow.validation_errors.length > 0 && (
                <div style={{ backgroundColor: 'var(--color-suspicious-bg)', border: '1px solid rgba(245, 158, 11, 0.4)', borderRadius: '8px', padding: '12px' }}>
                  <h4 style={{ fontSize: '0.85rem', color: '#fbbf24', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '4px' }}>
                    <AlertTriangle size={14} /> Anomaly Flags Warning
                  </h4>
                  {activeRow.validation_errors.map((e, idx) => (
                    <p key={idx} style={{ fontSize: '0.8rem', color: '#fcd34d' }}>• {e}</p>
                  ))}
                </div>
              )}

              <div className="form-row-2">
                <div className="form-group">
                  <label className="form-label">Ingested Raw Quantity ({activeRow.raw_unit})</label>
                  <input 
                    type="number" 
                    className="form-control"
                    value={editQty}
                    onChange={(e) => setEditQty(e.target.value)}
                  />
                </div>

                <div className="form-group">
                  <label className="form-label">Auditing Status Action</label>
                  <select 
                    className="form-control"
                    value={editStatus}
                    onChange={(e) => setEditStatus(e.target.value)}
                  >
                    <option value="PENDING_REVIEW">Pending Review</option>
                    <option value="SUSPICIOUS">Suspicious</option>
                    <option value="APPROVED">Approve & Lock Row</option>
                  </select>
                </div>
              </div>

              <div className="recalc-preview" style={{ background: 'rgba(139, 92, 246, 0.05)', borderStyle: 'solid' }}>
                <div className="recalc-row">
                  <span>Original Footprint:</span>
                  <span className="recalc-val">{parseFloat(activeRow.co2_emissions).toLocaleString()} kg CO2e</span>
                </div>
                <div className="recalc-row" style={{ color: 'var(--color-primary)' }}>
                  <span>Recalculated Footprint Preview:</span>
                  <span className="recalc-val" style={{ color: 'var(--color-primary)', fontSize: '1rem' }}>
                    {getRecalculatedEmissions().toLocaleString(undefined, { maximumFractionDigits: 2 })} kg CO2e
                  </span>
                </div>
              </div>

              <div className="form-group">
                <label className="form-label">Mandatory Audit Comment / Action Justification</label>
                <textarea 
                  className="form-control" 
                  rows={3} 
                  placeholder="State the rationale for manual adjustments (e.g. corrected invoice values, adjusted coordinate fallbacks...)"
                  value={editComment}
                  onChange={(e) => setEditComment(e.target.value)}
                />
              </div>

              {/* Audit history timeline */}
              {activeRow.audit_history.length > 0 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', borderTop: '1px solid rgba(255,255,255,0.05)', paddingTop: '12px' }}>
                  <h4 style={{ fontSize: '0.85rem', fontWeight: 600 }}><Clock size={12} style={{ marginRight: '4px' }} /> Audit Log History</h4>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', maxHeight: '120px', overflowY: 'auto' }}>
                    {activeRow.audit_history.map((hist, i) => (
                      <div key={i} style={{ fontSize: '0.75rem', backgroundColor: 'rgba(255,255,255,0.02)', padding: '8px', borderRadius: '6px', border: '1px solid rgba(255,255,255,0.03)' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--text-secondary)', marginBottom: '4px' }}>
                          <span style={{ fontWeight: 600 }}>{hist.user} ({hist.action})</span>
                          <span>{new Date(hist.timestamp).toLocaleString()}</span>
                        </div>
                        <p style={{ color: 'var(--text-primary)' }}>"{hist.comment}"</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="modal-footer">
              <button className="btn btn-secondary" onClick={() => setIsEditModalOpen(false)}>Cancel</button>
              <button 
                className="btn btn-primary" 
                onClick={submitRowEdit}
                disabled={isRecalculating || !editQty || parseFloat(editQty) < 0}
              >
                {isRecalculating ? 'Recalculating...' : 'Submit Adjustments'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 2: RAW SOURCE JSON INSPECTOR */}
      {isRawModalOpen && rawPayload && (
        <div className="modal-overlay">
          <div className="modal-content" style={{ maxWidth: '500px' }}>
            <div className="modal-header">
              <h3 className="panel-title">Source Payload Inspector</h3>
              <button className="action-btn-circle" onClick={() => setIsRawModalOpen(false)}>
                <X size={16} />
              </button>
            </div>
            
            <div className="modal-body">
              <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>This displays the original, un-normalized record segment fetched directly from the client source channel:</p>
              <pre style={{
                backgroundColor: '#05070c',
                border: '1px solid rgba(255,255,255,0.05)',
                borderRadius: '8px',
                padding: '16px',
                fontSize: '0.85rem',
                fontFamily: 'monospace',
                color: '#60a5fa',
                overflowX: 'auto',
                whiteSpace: 'pre-wrap',
                maxHeight: '300px'
              }}>
                {JSON.stringify(rawPayload, null, 2)}
              </pre>
            </div>

            <div className="modal-footer">
              <button className="btn btn-secondary" style={{ width: '100%' }} onClick={() => setIsRawModalOpen(false)}>Close Inspector</button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
