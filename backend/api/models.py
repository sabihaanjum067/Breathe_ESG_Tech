import uuid
from django.db import models

class Organization(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    name = models.CharField(max_length=255)
    created_at = models.DateTimeField(auto_now_add=True)

    def __str__(self):
        return self.name


class PlantCodeLookup(models.Model):
    organization = models.ForeignKey(Organization, on_delete=models.CASCADE, related_name='plant_lookups')
    plant_code = models.CharField(max_length=100)
    facility_name = models.CharField(max_length=255)
    country = models.CharField(max_length=100)
    region = models.CharField(max_length=100, blank=True, null=True)

    class Meta:
        unique_together = ('organization', 'plant_code')

    def __str__(self):
        return f"{self.plant_code} -> {self.facility_name} ({self.organization.name})"


class IngestionJob(models.Model):
    STATUS_CHOICES = [
        ('SUCCESS', 'Success'),
        ('PARTIAL_FAILED', 'Partial Failed'),
        ('FAILED', 'Failed'),
    ]
    SOURCE_CHOICES = [
        ('SAP', 'SAP ERP (Fuel & Procurement)'),
        ('UTILITY', 'Utility Portal (Electricity)'),
        ('TRAVEL', 'Corporate Travel API (Concur)'),
    ]

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    organization = models.ForeignKey(Organization, on_delete=models.CASCADE, related_name='ingestion_jobs')
    source_type = models.CharField(max_length=20, choices=SOURCE_CHOICES)
    filename = models.CharField(max_length=255, blank=True, null=True)
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default='SUCCESS')
    raw_data_summary = models.TextField(blank=True, null=True)
    created_at = models.DateTimeField(auto_now_add=True)

    def __str__(self):
        return f"{self.source_type} Ingest - {self.created_at.strftime('%Y-%m-%d %H:%M:%S')} ({self.organization.name})"


class ActivityData(models.Model):
    STATUS_CHOICES = [
        ('PENDING_REVIEW', 'Pending Review'),
        ('SUSPICIOUS', 'Suspicious'),
        ('FAILED', 'Failed'),
        ('APPROVED', 'Approved'),
    ]

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    organization = models.ForeignKey(Organization, on_delete=models.CASCADE, related_name='activities')
    ingestion_job = models.ForeignKey(IngestionJob, on_delete=models.CASCADE, related_name='activities')
    source_row_index = models.IntegerField(help_text="Row index or segment index in the source data")
    
    # Categorization
    scope = models.IntegerField(choices=[(1, 'Scope 1'), (2, 'Scope 2'), (3, 'Scope 3')])
    category = models.CharField(max_length=150, help_text="e.g. stationary_combustion, purchased_electricity, flights, hotels, ground_transport")
    description = models.TextField()

    # Raw / Normalized values
    raw_quantity = models.DecimalField(max_digits=18, decimal_places=4)
    raw_unit = models.CharField(max_length=50)
    normalized_quantity = models.DecimalField(max_digits=18, decimal_places=4)
    normalized_unit = models.CharField(max_length=50)
    
    # Emission factor and calculations
    co2_emissions = models.DecimalField(max_digits=18, decimal_places=4, help_text="Calculated carbon footprint in kg CO2e")
    emission_factor_used = models.TextField(help_text="Metadata or description of the emission factor used")
    
    # Status and validation
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default='PENDING_REVIEW')
    validation_errors = models.JSONField(default=list, blank=True, help_text="Array of warning/error messages describing anomalies or parsing flags")
    is_edited = models.BooleanField(default=False)
    
    # Audit tracking
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)
    approved_by = models.CharField(max_length=150, blank=True, null=True, help_text="User who signed off")
    approved_at = models.DateTimeField(blank=True, null=True)
    
    # Source tracking
    source_data_json = models.JSONField(help_text="Raw chunk of CSV row or JSON segment representation")

    def __str__(self):
        return f"{self.category} - {self.normalized_quantity} {self.normalized_unit} ({self.status})"


class ActivityDataHistory(models.Model):
    ACTION_CHOICES = [
        ('CREATE', 'Created'),
        ('EDIT', 'Edited'),
        ('FLAG_SUSPICIOUS', 'Flagged Suspicious'),
        ('APPROVE', 'Approved'),
        ('REJECT', 'Rejected'),
    ]

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    activity_data = models.ForeignKey(ActivityData, on_delete=models.CASCADE, related_name='audit_history')
    user = models.CharField(max_length=150, default='analyst@breatheesg.com')
    action = models.CharField(max_length=20, choices=ACTION_CHOICES)
    changes = models.JSONField(default=dict, blank=True, help_text="Audit details of fields updated: {'field_name': {'old': x, 'new': y}}")
    comment = models.TextField(blank=True, null=True)
    timestamp = models.DateTimeField(auto_now_add=True)

    def __str__(self):
        return f"{self.action} by {self.user} at {self.timestamp}"
