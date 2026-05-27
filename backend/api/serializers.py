from rest_framework import serializers
from .models import Organization, PlantCodeLookup, IngestionJob, ActivityData, ActivityDataHistory

class OrganizationSerializer(serializers.ModelSerializer):
    class Meta:
        model = Organization
        fields = ['id', 'name', 'created_at']


class PlantCodeLookupSerializer(serializers.ModelSerializer):
    class Meta:
        model = PlantCodeLookup
        fields = ['id', 'organization', 'plant_code', 'facility_name', 'country', 'region']


class IngestionJobSerializer(serializers.ModelSerializer):
    activities_count = serializers.SerializerMethodField()

    class Meta:
        model = IngestionJob
        fields = ['id', 'organization', 'source_type', 'filename', 'status', 'raw_data_summary', 'created_at', 'activities_count']

    def get_activities_count(self, obj):
        return obj.activities.count()


class ActivityDataHistorySerializer(serializers.ModelSerializer):
    class Meta:
        model = ActivityDataHistory
        fields = ['id', 'activity_data', 'user', 'action', 'changes', 'comment', 'timestamp']


class ActivityDataSerializer(serializers.ModelSerializer):
    audit_history = ActivityDataHistorySerializer(many=True, read_only=True)
    source_type = serializers.CharField(source='ingestion_job.source_type', read_only=True)
    filename = serializers.CharField(source='ingestion_job.filename', read_only=True)

    class Meta:
        model = ActivityData
        fields = [
            'id', 'organization', 'ingestion_job', 'source_row_index', 'source_type', 'filename',
            'scope', 'category', 'description', 'raw_quantity', 'raw_unit', 
            'normalized_quantity', 'normalized_unit', 'co2_emissions', 'emission_factor_used',
            'status', 'validation_errors', 'is_edited', 'created_at', 'updated_at', 
            'approved_by', 'approved_at', 'source_data_json', 'audit_history'
        ]
