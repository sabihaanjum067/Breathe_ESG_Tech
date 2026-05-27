import json
from decimal import Decimal
from django.shortcuts import get_object_or_404
from django.utils import timezone
from django.db.models import Sum, Count
from django.db import transaction
from rest_framework import viewsets, status
from rest_framework.decorators import action
from rest_framework.response import Response
from rest_framework.views import APIView

from .models import Organization, PlantCodeLookup, IngestionJob, ActivityData, ActivityDataHistory
from .serializers import (
    OrganizationSerializer, PlantCodeLookupSerializer, IngestionJobSerializer,
    ActivityDataSerializer, ActivityDataHistorySerializer
)
from .parsers import parse_sap_csv, parse_utility_csv, parse_travel_json

class OrganizationViewSet(viewsets.ModelViewSet):
    queryset = Organization.objects.all()
    serializer_class = OrganizationSerializer


class PlantCodeLookupViewSet(viewsets.ModelViewSet):
    queryset = PlantCodeLookup.objects.all()
    serializer_class = PlantCodeLookupSerializer

    def get_queryset(self):
        org_id = self.request.query_params.get('organization')
        if org_id:
            return self.queryset.filter(organization_id=org_id)
        return self.queryset


class IngestionJobViewSet(viewsets.ReadOnlyModelViewSet):
    queryset = IngestionJob.objects.all().order_by('-created_at')
    serializer_class = IngestionJobSerializer

    def get_queryset(self):
        queryset = IngestionJob.objects.all().order_by('-created_at')
        org_id = self.request.query_params.get('organization')
        if org_id:
            queryset = queryset.filter(organization_id=org_id)
        return queryset


class ActivityDataViewSet(viewsets.ModelViewSet):
    queryset = ActivityData.objects.all().order_by('-created_at')
    serializer_class = ActivityDataSerializer

    def get_queryset(self):
        queryset = ActivityData.objects.all().order_by('-created_at')
        org_id = self.request.query_params.get('organization')
        job_id = self.request.query_params.get('ingestion_job')
        scope = self.request.query_params.get('scope')
        status_param = self.request.query_params.get('status')
        category = self.request.query_params.get('category')
        search = self.request.query_params.get('search')

        if org_id:
            queryset = queryset.filter(organization_id=org_id)
        if job_id:
            queryset = queryset.filter(ingestion_job_id=job_id)
        if scope:
            queryset = queryset.filter(scope=scope)
        if status_param:
            queryset = queryset.filter(status=status_param)
        if category:
            queryset = queryset.filter(category=category)
        if search:
            queryset = queryset.filter(description__icontains=search) | queryset.filter(category__icontains=search)

        return queryset

    @transaction.atomic
    def update(self, request, *args, **kwargs):
        """
        Custom update method. When an analyst edits a row, we track the audit trail,
        recalculate the emissions on the fly, and set `is_edited = True`.
        """
        instance = self.get_object_or_404_by_pk()
        old_raw_qty = instance.raw_quantity
        old_normalized_qty = instance.normalized_quantity
        old_emissions = instance.co2_emissions
        old_status = instance.status

        # Read edit values from payload
        new_raw_qty_str = request.data.get('raw_quantity')
        new_status = request.data.get('status')
        comment = request.data.get('comment', 'Manually adjusted by sustainability analyst.')

        changes = {}

        if new_raw_qty_str is not None:
            new_raw_qty = Decimal(str(new_raw_qty_str))
            if new_raw_qty != old_raw_qty:
                changes['raw_quantity'] = {'old': float(old_raw_qty), 'new': float(new_raw_qty)}
                instance.raw_quantity = new_raw_qty
                
                # Perform recalculation
                # Calculate ratio between raw and normalized from the original record
                if old_raw_qty > 0:
                    ratio = old_normalized_qty / old_raw_qty
                else:
                    ratio = Decimal('1.0')

                new_normalized_qty = new_raw_qty * ratio
                changes['normalized_quantity'] = {'old': float(old_normalized_qty), 'new': float(new_normalized_qty)}
                instance.normalized_quantity = new_normalized_qty

                # Recalculate emissions using ratio of original emissions per normalized unit
                if old_normalized_qty > 0:
                    factor_rate = old_emissions / old_normalized_qty
                else:
                    factor_rate = Decimal('0.0')

                new_emissions = new_normalized_qty * factor_rate
                changes['co2_emissions'] = {'old': float(old_emissions), 'new': float(new_emissions)}
                instance.co2_emissions = new_emissions
                instance.is_edited = True

        if new_status and new_status != old_status:
            changes['status'] = {'old': old_status, 'new': new_status}
            instance.status = new_status
            if new_status == 'APPROVED':
                instance.approved_by = request.data.get('user', 'analyst@breatheesg.com')
                instance.approved_at = timezone.now()

        if changes:
            instance.save()
            # Write to audit trail history
            ActivityDataHistory.objects.create(
                activity_data=instance,
                user=request.data.get('user', 'analyst@breatheesg.com'),
                action='EDIT',
                changes=changes,
                comment=comment
            )

        serializer = self.get_serializer(instance)
        return Response(serializer.data)

    @action(detail=True, methods=['post'])
    @transaction.atomic
    def approve(self, request, pk=None):
        """Action to sign off on a specific row."""
        instance = self.get_object_or_404_by_pk()
        if instance.status == 'APPROVED':
            return Response({'detail': 'Row is already approved and locked.'}, status=status.HTTP_400_BAD_REQUEST)

        old_status = instance.status
        instance.status = 'APPROVED'
        instance.approved_by = request.data.get('user', 'analyst@breatheesg.com')
        instance.approved_at = timezone.now()
        instance.save()

        # Audit record
        ActivityDataHistory.objects.create(
            activity_data=instance,
            user=request.data.get('user', 'analyst@breatheesg.com'),
            action='APPROVE',
            changes={'status': {'old': old_status, 'new': 'APPROVED'}},
            comment=request.data.get('comment', 'Signed off for audit locking.')
        )

        serializer = self.get_serializer(instance)
        return Response(serializer.data)

    @action(detail=True, methods=['post'])
    @transaction.atomic
    def flag_suspicious(self, request, pk=None):
        """Action to flag a specific row as suspicious/requiring attention."""
        instance = self.get_object_or_404_by_pk()
        old_status = instance.status
        instance.status = 'SUSPICIOUS'
        
        # Append validation warning
        comment = request.data.get('comment', 'Flagged as suspicious by sustainability analyst.')
        if comment not in instance.validation_errors:
            instance.validation_errors.append(comment)
        instance.save()

        # Audit record
        ActivityDataHistory.objects.create(
            activity_data=instance,
            user=request.data.get('user', 'analyst@breatheesg.com'),
            action='FLAG_SUSPICIOUS',
            changes={'status': {'old': old_status, 'new': 'SUSPICIOUS'}},
            comment=comment
        )

        serializer = self.get_serializer(instance)
        return Response(serializer.data)

    @action(detail=False, methods=['post'])
    @transaction.atomic
    def bulk_approve(self, request):
        """Allows bulk approving a selection of row IDs."""
        ids = request.data.get('ids', [])
        user = request.data.get('user', 'analyst@breatheesg.com')
        comment = request.data.get('comment', 'Bulk sign-off.')
        
        if not ids:
            return Response({'detail': 'No row IDs provided for bulk approval.'}, status=status.HTTP_400_BAD_REQUEST)

        updated_count = 0
        for row_id in ids:
            try:
                row = ActivityData.objects.get(pk=row_id)
                if row.status != 'APPROVED':
                    old_status = row.status
                    row.status = 'APPROVED'
                    row.approved_by = user
                    row.approved_at = timezone.now()
                    row.save()
                    
                    ActivityDataHistory.objects.create(
                        activity_data=row,
                        user=user,
                        action='APPROVE',
                        changes={'status': {'old': old_status, 'new': 'APPROVED'}},
                        comment=comment
                    )
                    updated_count += 1
            except ActivityData.DoesNotExist:
                continue

        return Response({'detail': f'Successfully approved {updated_count} rows.'})

    def get_object_or_404_by_pk(self):
        return get_object_or_404(ActivityData, pk=self.kwargs.get('pk'))


class IngestDataView(APIView):
    """
    Endpoint for uploading CSV files (SAP / Utility) or triggering travel API simulation pull (TRAVEL).
    """
    @transaction.atomic
    def post(self, request):
        org_id = request.data.get('organization')
        source_type = request.data.get('source_type')
        
        if not org_id or not source_type:
            return Response({'error': 'Organization ID and Source Type are required fields.'}, status=status.HTTP_400_BAD_REQUEST)

        organization = get_object_or_404(Organization, pk=org_id)

        # Create the Ingestion Job
        job = IngestionJob.objects.create(
            organization=organization,
            source_type=source_type,
            filename=request.FILES.get('file').name if 'file' in request.FILES else f"Simulated API Pull (Concur)",
            status='SUCCESS',
            raw_data_summary=""
        )

        rows_parsed = 0
        try:
            if source_type == 'SAP':
                csv_file = request.FILES.get('file')
                if not csv_file:
                    return Response({'error': 'No file uploaded for SAP ingestion.'}, status=status.HTTP_400_BAD_REQUEST)
                
                content = csv_file.read().decode('utf-8', errors='ignore')
                rows_parsed = parse_sap_csv(content, organization, job)
                job.raw_data_summary = f"Parsed SAP CSV flat-file with {rows_parsed} rows of transactions."
                
            elif source_type == 'UTILITY':
                csv_file = request.FILES.get('file')
                if not csv_file:
                    return Response({'error': 'No file uploaded for Utility ingestion.'}, status=status.HTTP_400_BAD_REQUEST)
                
                content = csv_file.read().decode('utf-8', errors='ignore')
                rows_parsed = parse_utility_csv(content, organization, job)
                job.raw_data_summary = f"Parsed Utility PGE CSV billing portal export with {rows_parsed} raw rows, prorated to calendar months."
                
            elif source_type == 'TRAVEL':
                # Can accept file upload or simulated payload
                travel_file = request.FILES.get('file')
                if travel_file:
                    content = travel_file.read().decode('utf-8', errors='ignore')
                else:
                    # Simulated API Pull Payload
                    content = request.data.get('payload')
                    if not content:
                        # Generate simulated Concur API response on-the-fly to show excellent API simulation!
                        simulated_data = [
                            {
                                "type": "AIR",
                                "date": "2026-05-10",
                                "flight_number": "UA402",
                                "departure_airport": "SFO",
                                "arrival_airport": "JFK",
                                "cabin_class": "Business",
                                "distance_km": None # Haversine fallback will calculate SFO -> JFK (approx 4150 km)
                            },
                            {
                                "type": "AIR",
                                "date": "2026-05-18",
                                "flight_number": "LH430",
                                "departure_airport": "FRA",
                                "arrival_airport": "ORD",
                                "cabin_class": "Economy",
                                "distance_km": 6920.0
                            },
                            {
                                "type": "AIR",
                                "date": "2026-05-24",
                                "flight_number": "EK512",
                                "departure_airport": "DXB",
                                "arrival_airport": "DEL",
                                "cabin_class": "Economy",
                                "distance_km": None # Haversine fallback will calculate DXB -> DEL (approx 2180 km)
                            },
                            {
                                "type": "HOTEL",
                                "date": "2026-05-10",
                                "hotel_name": "Hilton Times Square",
                                "room_nights": None,
                                "check_in": "2026-05-10",
                                "check_out": "2026-05-14",
                                "city": "New York",
                                "country_code": "US"
                            },
                            {
                                "type": "HOTEL",
                                "date": "2026-05-18",
                                "hotel_name": "Sheraton Frankfurt",
                                "room_nights": 2,
                                "city": "Frankfurt",
                                "country_code": "DE"
                            },
                            {
                                "type": "CAR",
                                "date": "2026-05-12",
                                "provider": "Hertz Rental",
                                "distance_miles": 120,
                                "spend_amount": 180.0
                            },
                            {
                                "type": "TAXI",
                                "date": "2026-05-20",
                                "provider": "Uber DE",
                                "spend_amount": 45.50
                            }
                        ]
                        content = json.dumps(simulated_data)
                
                rows_parsed = parse_travel_json(content, organization, job)
                job.raw_data_summary = f"Simulated Concur API pull, parsed {rows_parsed} travel bookings segments (flights, hotels, ground)."
            
            else:
                raise ValueError(f"Unsupported source type '{source_type}'.")

            if rows_parsed == 0:
                job.status = 'FAILED'
                job.save()
                return Response({'error': 'No records could be parsed. Check headers or file content.'}, status=status.HTTP_400_BAD_REQUEST)

            job.save()
            return Response({
                'job_id': job.id,
                'source_type': source_type,
                'status': job.status,
                'rows_parsed': rows_parsed,
                'summary': job.raw_data_summary
            })

        except Exception as e:
            job.status = 'FAILED'
            job.raw_data_summary = f"Parsing error occurred: {str(e)}"
            job.save()
            return Response({'error': str(e)}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)


class MetricsDashboardView(APIView):
    """
    Returns summarized carbon accounting metrics and statistics.
    """
    def get(self, request):
        org_id = request.query_params.get('organization')
        if not org_id:
            return Response({'error': 'Organization ID is required.'}, status=status.HTTP_400_BAD_REQUEST)

        # Get activities for this client
        activities = ActivityData.objects.filter(organization_id=org_id)

        # High level summaries (all emissions, pending, approved, suspicious)
        summary = activities.aggregate(
            total_emissions=Sum('co2_emissions'),
            pending_count=Count('id', filter=timezone.models.Q(status='PENDING_REVIEW')),
            suspicious_count=Count('id', filter=timezone.models.Q(status='SUSPICIOUS')),
            approved_count=Count('id', filter=timezone.models.Q(status='APPROVED')),
            failed_count=Count('id', filter=timezone.models.Q(status='FAILED')),
        )

        total_emissions = summary.get('total_emissions') or Decimal('0.0')
        pending_count = summary.get('pending_count') or 0
        suspicious_count = summary.get('suspicious_count') or 0
        approved_count = summary.get('approved_count') or 0
        failed_count = summary.get('failed_count') or 0
        
        # Scope breakdown
        scope_emissions = activities.values('scope').annotate(emissions=Sum('co2_emissions')).order_by('scope')
        scopes = {1: 0.0, 2: 0.0, 3: 0.0}
        for item in scope_emissions:
            scopes[item['scope']] = float(item['emissions'] or 0)

        # Category breakdown
        category_emissions = activities.values('category').annotate(
            emissions=Sum('co2_emissions'),
            count=Count('id')
        ).order_by('-emissions')

        # Billing history timeline / monthly breakdown
        # SQLite-compatible month grouping
        monthly_emissions = []
        # Query monthly emissions by checking the 'created_at' date
        months = activities.values('created_at').annotate(emissions=Sum('co2_emissions'))
        monthly_map = {}
        for m in months:
            date_val = m['created_at']
            if date_val:
                key = date_val.strftime('%Y-%m')
                monthly_map[key] = monthly_map.get(key, Decimal('0.0')) + (m['emissions'] or Decimal('0.0'))
        
        for k, v in sorted(monthly_map.items()):
            monthly_emissions.append({
                'month': datetime.strptime(k, '%Y-%m').strftime('%b %Y'),
                'emissions_t': float(v) / 1000.0 # convert kg to Metric Tons
            })

        return Response({
            'total_emissions_kg': float(total_emissions),
            'total_emissions_t': float(total_emissions) / 1000.0,
            'pending_count': pending_count,
            'suspicious_count': suspicious_count,
            'approved_count': approved_count,
            'failed_count': failed_count,
            'scope_breakdown_kg': scopes,
            'scope_breakdown_t': {f"Scope {k}": v / 1000.0 for k, v in scopes.items()},
            'category_breakdown': [
                {
                    'category': item['category'],
                    'emissions_kg': float(item['emissions'] or 0),
                    'emissions_t': float(item['emissions'] or 0) / 1000.0,
                    'count': item['count']
                } for item in category_emissions
            ],
            'monthly_trend': monthly_emissions
        })
