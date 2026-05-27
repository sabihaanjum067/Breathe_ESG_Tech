from django.urls import path, include
from rest_framework.routers import DefaultRouter
from .views import (
    OrganizationViewSet, PlantCodeLookupViewSet, IngestionJobViewSet,
    ActivityDataViewSet, IngestDataView, MetricsDashboardView
)

router = DefaultRouter()
router.register(r'organizations', OrganizationViewSet, basename='organization')
router.register(r'plant-lookups', PlantCodeLookupViewSet, basename='plant-lookup')
router.register(r'ingestion-jobs', IngestionJobViewSet, basename='ingestion-job')
router.register(r'activities', ActivityDataViewSet, basename='activity')

urlpatterns = [
    path('', include(router.urls)),
    path('ingest/', IngestDataView.as_view(), name='ingest'),
    path('metrics/', MetricsDashboardView.as_view(), name='metrics'),
]
