"use client";

import * as React from "react";
import Image from "next/image";
import { Building2, Download, Pencil, Plus, Search, Eye, RefreshCw } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Panel, PanelContent, PanelHeader, PanelTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { FormField } from "@/components/ui/form-field";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ErrorBanner } from "@/components/patterns/error-banner";
import { getPropertyStatusChoices } from "@/lib/property-lifecycle";

type PropertyType = "APARTMENT" | "VILLA" | "PLOT" | "COMMERCIAL" | "PENTHOUSE" | "STUDIO";
type PropertyStatus = "AVAILABLE" | "RESERVED" | "SOLD" | "INACTIVE";
type PropertyListingType = "SALE" | "RENT" | "BOTH";

interface PropertyRow {
  id: string;
  title: string;
  location: string;
  propertyType: PropertyType;
  listingType: PropertyListingType;
  bhk: number | null;
  price: string | number | null;
  status: PropertyStatus;
  enquiryCount: number;
  createdAt: string;
  updatedAt: string;
}

interface PropertyDetail extends PropertyRow {
  transactionClassification: "SALE" | "RENTAL" | "MIXED" | "UNCLASSIFIED";
  assignedUsers: Array<{ id: string; fullName: string; email: string; role: string }>;
  assignments: Array<{
    assignedToUserId: string;
    assignedTo: { id: string; fullName: string; email: string; role: string };
  }>;
  assignmentOptions: Array<{ id: string; fullName: string; email: string; role: string }>;
  media: Array<{ id: string; contentType: string; sizeBytes: number; sortOrder: number; createdAt: string }>;
  activityHistory: Array<{ id: string; action: string; createdAt: string; actorUserId: string | null; ipAddress: string | null }>;
  interestedLeads: Array<{
    id: string;
    fullName: string;
    status: string;
    intent: string;
    assignedToUserId: string | null;
    customerId: string | null;
  }>;
  leadInterests: Array<{
    id: string;
    notes: string | null;
    createdAt: string;
    lead: { id: string; fullName: string; status: string; assignedToUserId: string | null; customerId: string | null } | null;
  }>;
  appointments: Array<{
    id: string;
    title: string;
    status: string;
    startsAt: string;
    completedAt: string | null;
    leadId: string | null;
    customerId: string | null;
    assignedToUserId: string | null;
  }>;
}

function formatPrice(value: string | number | null) {
  if (value === null || value === undefined) return "Price not set";
  const amount = typeof value === "string" ? Number(value) : value;
  if (!Number.isFinite(amount)) return "Price not set";
  return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(amount);
}

export function PropertiesWorkspace({
  companyId,
  isSuperAdmin,
  canWrite,
}: {
  companyId: string;
  isSuperAdmin: boolean;
  canWrite: boolean;
}) {
  const [items, setItems] = React.useState<PropertyRow[]>([]);
  const [total, setTotal] = React.useState(0);
  const [page, setPage] = React.useState(1);
  const [totalPages, setTotalPages] = React.useState(1);
  const [search, setSearch] = React.useState("");
  const [location, setLocation] = React.useState("");
  const [propertyType, setPropertyType] = React.useState("");
  const [listingType, setListingType] = React.useState("");
  const [status, setStatus] = React.useState("");
  const [sortBy, setSortBy] = React.useState("createdAt");
  const [sortDir, setSortDir] = React.useState("desc");
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [feedback, setFeedback] = React.useState<string | null>(null);
  const [editorOpen, setEditorOpen] = React.useState(false);
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [detail, setDetail] = React.useState<PropertyDetail | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [savingAssignments, setSavingAssignments] = React.useState(false);
  const [assignedUserIds, setAssignedUserIds] = React.useState<string[]>([]);
  const [uploadingImages, setUploadingImages] = React.useState(false);

  const [title, setTitle] = React.useState("");
  const [formLocation, setFormLocation] = React.useState("");
  const [formType, setFormType] = React.useState<PropertyType>("APARTMENT");
  const [formListingType, setFormListingType] = React.useState<PropertyListingType>("SALE");
  const [bhk, setBhk] = React.useState("");
  const [price, setPrice] = React.useState("");
  const [formStatus, setFormStatus] = React.useState<PropertyStatus>("AVAILABLE");
  const [originalStatus, setOriginalStatus] = React.useState<PropertyStatus | null>(null);

  const load = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (isSuperAdmin && companyId) params.set("companyId", companyId);
      if (search.trim()) params.set("search", search.trim());
      if (location.trim()) params.set("location", location.trim());
      if (propertyType) params.set("propertyType", propertyType);
      if (listingType) params.set("listingType", listingType);
      if (status) params.set("status", status);
      params.set("sortBy", sortBy);
      params.set("sortDir", sortDir);
      params.set("page", String(page));
      params.set("limit", "20");
      const res = await fetch(`/api/v1/properties?${params.toString()}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error?.message ?? "Failed to load properties.");
      setItems(data.data.items);
      setTotal(data.data.total);
      setTotalPages(data.data.totalPages);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load properties.");
    } finally {
      setLoading(false);
    }
  }, [companyId, isSuperAdmin, listingType, location, page, propertyType, search, sortBy, sortDir, status]);

  React.useEffect(() => {
    void load();
  }, [load]);

  const openCreate = () => {
    setEditingId(null);
    setOriginalStatus(null);
    setTitle("");
    setFormLocation("");
    setFormType("APARTMENT");
    setFormListingType("SALE");
    setBhk("");
    setPrice("");
    setFormStatus("AVAILABLE");
    setEditorOpen(true);
  };

  const openEdit = (property: PropertyRow) => {
    setEditingId(property.id);
    setOriginalStatus(property.status);
    setTitle(property.title);
    setFormLocation(property.location);
    setFormType(property.propertyType);
    setFormListingType(property.listingType);
    setBhk(property.bhk?.toString() ?? "");
    setPrice(property.price?.toString() ?? "");
    setFormStatus(property.status);
    setEditorOpen(true);
  };

  const openDetail = async (propertyId: string) => {
    try {
      const params = new URLSearchParams();
      if (isSuperAdmin && companyId) params.set("companyId", companyId);
      const res = await fetch(`/api/v1/properties/${propertyId}?${params.toString()}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error?.message ?? "Failed to load property.");
      const property = data.data.property as PropertyDetail;
      setDetail(property);
      setAssignedUserIds(property.assignments.map((assignment) => assignment.assignedToUserId));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load property.");
    }
  };

  const saveAssignments = async () => {
    if (!detail) return;
    setSavingAssignments(true);
    setError(null);
    try {
      const res = await fetch(`/api/v1/properties/${detail.id}/assignments`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(isSuperAdmin ? { companyId } : {}),
          userIds: assignedUserIds,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error?.message ?? "Failed to update property assignments.");
      setFeedback("Property assignments updated.");
      await openDetail(detail.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update property assignments.");
    } finally {
      setSavingAssignments(false);
    }
  };

  const uploadImages = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    if (!detail || files.length === 0) return;
    setUploadingImages(true);
    setError(null);
    try {
      for (const file of files) {
        const formData = new FormData();
        formData.set("image", file);
        const query = isSuperAdmin ? `?companyId=${encodeURIComponent(companyId)}` : "";
        const res = await fetch(`/api/v1/properties/${detail.id}/media${query}`, {
          method: "POST",
          body: formData,
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data?.error?.message ?? `Failed to upload ${file.name}.`);
        }
      }
      setFeedback("Property gallery updated.");
      await openDetail(detail.id);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to upload property image.");
      await openDetail(detail.id);
    } finally {
      setUploadingImages(false);
      event.target.value = "";
    }
  };

  const deleteImage = async (mediaId: string) => {
    if (!detail) return;
    setError(null);
    try {
      const query = isSuperAdmin ? `?companyId=${encodeURIComponent(companyId)}` : "";
      const res = await fetch(
        `/api/v1/properties/${detail.id}/media/${mediaId}${query}`,
        { method: "DELETE" }
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error?.message ?? "Failed to delete property image.");
      setFeedback("Property image deleted.");
      await openDetail(detail.id);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete property image.");
    }
  };

  const mediaUrl = (propertyId: string, mediaId: string) => {
    const query = isSuperAdmin ? `?companyId=${encodeURIComponent(companyId)}` : "";
    return `/api/v1/properties/${propertyId}/media/${mediaId}${query}`;
  };

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const payload = {
        ...(isSuperAdmin && companyId ? { companyId } : {}),
        title: title.trim(),
        location: formLocation.trim(),
        propertyType: formType,
        listingType: formListingType,
        bhk: bhk ? Number(bhk) : null,
        price: price ? Number(price) : null,
        status: formStatus,
      };
      const res = await fetch(
        editingId ? `/api/v1/properties/${editingId}` : "/api/v1/properties",
        {
          method: editingId ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        }
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error?.message ?? "Failed to save property.");
      setEditorOpen(false);
      setFeedback(editingId ? "Property updated." : "Property created.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save property.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        breadcrumb="CRM"
        title="Properties"
        description="Tenant-scoped property inventory, CRM relationships and appointment attribution"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button asChild variant="secondary" size="sm">
              <a
                href={`/api/v1/properties/export?${new URLSearchParams({
                  ...(isSuperAdmin && companyId ? { companyId } : {}),
                  ...(search.trim() ? { search: search.trim() } : {}),
                  ...(status ? { status } : {}),
                  ...(propertyType ? { propertyType } : {}),
                }).toString()}`}
              >
                <Download className="mr-1.5 h-4 w-4" />
                Export CSV
              </a>
            </Button>
            {canWrite && (
              <Button size="sm" onClick={openCreate}>
                <Plus className="mr-1.5 h-4 w-4" />
                Add Property
              </Button>
            )}
          </div>
        }
      />

      {error && <ErrorBanner title="Properties Error" message={error} />}
      {feedback && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-900">
          {feedback}
          <button type="button" className="ml-3 text-xs underline" onClick={() => setFeedback(null)}>
            Dismiss
          </button>
        </div>
      )}

      <Panel>
        <PanelHeader>
          <PanelTitle className="flex items-center gap-2 text-base">
            <Building2 className="h-4 w-4" />
            Property Inventory ({total})
          </PanelTitle>
        </PanelHeader>
        <PanelContent className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <div className="relative lg:col-span-2">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
              <Input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    setPage(1);
                    void load();
                  }
                }}
                placeholder="Search title or location"
                className="pl-8"
              />
            </div>
            <Input
              value={location}
              onChange={(event) => setLocation(event.target.value)}
              placeholder="Location"
            />
            <Select value={propertyType} onChange={(event) => setPropertyType(event.target.value)}>
              <option value="">All Types</option>
              <option value="APARTMENT">Apartment</option>
              <option value="VILLA">Villa</option>
              <option value="PLOT">Plot</option>
              <option value="COMMERCIAL">Commercial</option>
              <option value="PENTHOUSE">Penthouse</option>
              <option value="STUDIO">Studio</option>
            </Select>
            <Select value={listingType} onChange={(event) => setListingType(event.target.value)}>
              <option value="">All Listing Types</option>
              <option value="SALE">For Sale</option>
              <option value="RENT">For Rent</option>
              <option value="BOTH">Sale or Rent</option>
            </Select>
            <Select value={status} onChange={(event) => setStatus(event.target.value)}>
              <option value="">All Availability</option>
              <option value="AVAILABLE">Available</option>
              <option value="RESERVED">Reserved</option>
              <option value="SOLD">Sold</option>
              <option value="INACTIVE">Inactive</option>
            </Select>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Select
              value={sortBy}
              onChange={(event) => setSortBy(event.target.value)}
              aria-label="Sort properties"
              className="w-44"
            >
              <option value="createdAt">Newest</option>
              <option value="title">Title</option>
              <option value="location">Location</option>
              <option value="price">Price</option>
              <option value="status">Availability</option>
              <option value="enquiryCount">Enquiries</option>
            </Select>
            <Select
              value={sortDir}
              onChange={(event) => setSortDir(event.target.value)}
              aria-label="Sort direction"
              className="w-32"
            >
              <option value="desc">Descending</option>
              <option value="asc">Ascending</option>
            </Select>
            <Button type="button" variant="secondary" size="sm" onClick={() => void load()}>
              <RefreshCw className="mr-1.5 h-4 w-4" />
              Refresh
            </Button>
          </div>

          {loading ? (
            <p className="py-10 text-center text-sm text-slate-500">Loading properties...</p>
          ) : items.length === 0 ? (
            <div className="py-12 text-center">
              <Building2 className="mx-auto h-8 w-8 text-slate-300" />
              <p className="mt-2 text-sm font-medium text-slate-900">No properties found</p>
              <p className="mt-1 text-xs text-slate-500">Adjust filters or add a property to the tenant inventory.</p>
            </div>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b text-slate-500">
                    <tr>
                      <th className="px-2 py-2">Property</th>
                      <th className="px-2 py-2">Type</th>
                      <th className="px-2 py-2">Listing</th>
                      <th className="px-2 py-2">BHK</th>
                      <th className="px-2 py-2">Price</th>
                      <th className="px-2 py-2">Availability</th>
                      <th className="px-2 py-2">Enquiries</th>
                      <th className="px-2 py-2">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((property) => (
                      <tr key={property.id} className="border-b border-slate-100">
                        <td className="px-2 py-3">
                          <p className="font-medium text-slate-900">{property.title}</p>
                          <p className="text-slate-500">{property.location}</p>
                        </td>
                        <td className="px-2 py-3">{property.propertyType}</td>
                        <td className="px-2 py-3">{property.listingType}</td>
                        <td className="px-2 py-3">{property.bhk ?? "—"}</td>
                        <td className="px-2 py-3">{formatPrice(property.price)}</td>
                        <td className="px-2 py-3"><Badge variant="neutral">{property.status}</Badge></td>
                        <td className="px-2 py-3">{property.enquiryCount}</td>
                        <td className="px-2 py-3">
                          <div className="flex gap-1">
                            <Button variant="secondary" size="sm" onClick={() => void openDetail(property.id)}>
                              <Eye className="h-3.5 w-3.5" />
                            </Button>
                            {canWrite && (
                              <Button variant="secondary" size="sm" onClick={() => openEdit(property)}>
                                <Pencil className="h-3.5 w-3.5" />
                              </Button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {totalPages > 1 && (
                <div className="flex items-center justify-between text-xs text-slate-600">
                  <span>Page {page} of {totalPages}</span>
                  <div className="flex gap-2">
                    <Button variant="secondary" size="sm" disabled={page <= 1} onClick={() => setPage((value) => value - 1)}>Previous</Button>
                    <Button variant="secondary" size="sm" disabled={page >= totalPages} onClick={() => setPage((value) => value + 1)}>Next</Button>
                  </div>
                </div>
              )}
            </>
          )}
        </PanelContent>
      </Panel>

      <Dialog open={editorOpen} onOpenChange={setEditorOpen}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>{editingId ? "Edit Property" : "Add Property"}</DialogTitle>
            <DialogDescription>Maintains the existing tenant property inventory. No external listing or image provider is assumed.</DialogDescription>
          </DialogHeader>
          <form onSubmit={save} className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <FormField htmlFor="property-title" label="Title" required>
                <Input id="property-title" value={title} onChange={(event) => setTitle(event.target.value)} required />
              </FormField>
              <FormField htmlFor="property-location" label="Location" required>
                <Input id="property-location" value={formLocation} onChange={(event) => setFormLocation(event.target.value)} required />
              </FormField>
              <FormField htmlFor="property-type" label="Property Type" required>
                <Select id="property-type" value={formType} onChange={(event) => setFormType(event.target.value as PropertyType)}>
                  <option value="APARTMENT">Apartment</option>
                  <option value="VILLA">Villa</option>
                  <option value="PLOT">Plot</option>
                  <option value="COMMERCIAL">Commercial</option>
                  <option value="PENTHOUSE">Penthouse</option>
                  <option value="STUDIO">Studio</option>
                </Select>
              </FormField>
              <FormField htmlFor="property-listing-type" label="Listing Type" required>
                <Select
                  id="property-listing-type"
                  value={formListingType}
                  onChange={(event) => setFormListingType(event.target.value as PropertyListingType)}
                >
                  <option value="SALE">For Sale</option>
                  <option value="RENT">For Rent</option>
                  <option value="BOTH">Sale or Rent</option>
                </Select>
              </FormField>
              <FormField htmlFor="property-status" label="Availability">
                <Select id="property-status" value={formStatus} onChange={(event) => setFormStatus(event.target.value as PropertyStatus)}>
                  {getPropertyStatusChoices(originalStatus).map((statusOption) => (
                    <option key={statusOption} value={statusOption}>
                      {statusOption === "AVAILABLE"
                        ? "Available"
                        : statusOption === "RESERVED"
                          ? "Reserved"
                          : statusOption === "SOLD"
                            ? "Sold"
                            : "Inactive"}
                    </option>
                  ))}
                </Select>
              </FormField>
              <FormField htmlFor="property-bhk" label="BHK">
                <Input id="property-bhk" type="number" min="0" max="20" value={bhk} onChange={(event) => setBhk(event.target.value)} />
              </FormField>
              <FormField htmlFor="property-price" label="Price (INR)">
                <Input id="property-price" type="number" min="0" step="0.01" value={price} onChange={(event) => setPrice(event.target.value)} />
              </FormField>
            </div>
            <DialogFooter>
              <Button type="button" variant="secondary" onClick={() => setEditorOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={saving}>{saving ? "Saving..." : "Save Property"}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(detail)} onOpenChange={(open) => { if (!open) setDetail(null); }}>
        <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
          {detail && (
            <>
              <DialogHeader>
                <DialogTitle>{detail.title}</DialogTitle>
                <DialogDescription>{detail.location} · {detail.propertyType} · {detail.listingType} · {detail.status}</DialogDescription>
              </DialogHeader>
              <div className="grid gap-3 sm:grid-cols-4">
                <div className="rounded border p-3 text-xs"><p className="text-slate-500">BHK</p><p className="mt-1 font-semibold">{detail.bhk ?? "—"}</p></div>
                <div className="rounded border p-3 text-xs"><p className="text-slate-500">Price</p><p className="mt-1 font-semibold">{formatPrice(detail.price)}</p></div>
                <div className="rounded border p-3 text-xs"><p className="text-slate-500">Enquiries</p><p className="mt-1 font-semibold">{detail.enquiryCount}</p></div>
                <div className="rounded border p-3 text-xs"><p className="text-slate-500">Related Leads</p><p className="mt-1 font-semibold">{detail.interestedLeads.length}</p></div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="rounded border p-3 text-xs">
                  <p className="text-slate-500">Interested Lead Intent Mix</p>
                  <p className="mt-1 font-semibold">{detail.transactionClassification}</p>
                  <p className="mt-1 text-slate-500">Derived from linked lead BUY/RENT intent and distinct from this property&apos;s listing type.</p>
                </div>
                <div className="rounded border p-3 text-xs">
                  <p className="text-slate-500">Assigned Through Leads/Appointments</p>
                  {detail.assignedUsers.length ? (
                    <div className="mt-2 flex flex-wrap gap-2">
                      {detail.assignedUsers.map((user) => (
                        <Badge key={user.id} variant="neutral">{user.fullName} · {user.role}</Badge>
                      ))}
                    </div>
                  ) : <p className="mt-1 text-slate-500">No assigned relationship found.</p>}
                </div>
              </div>

              {canWrite && (
                <Panel>
                  <PanelHeader><PanelTitle className="text-sm">Property Assignments</PanelTitle></PanelHeader>
                  <PanelContent className="space-y-3">
                    <p className="text-xs text-slate-500">Assign active sales representatives or managers responsible for this listing.</p>
                    <div className="grid gap-2 sm:grid-cols-2">
                      {detail.assignmentOptions.map((user) => (
                        <label key={user.id} className="flex items-start gap-2 rounded border p-2 text-xs">
                          <input
                            type="checkbox"
                            checked={assignedUserIds.includes(user.id)}
                            onChange={(event) =>
                              setAssignedUserIds((current) =>
                                event.target.checked
                                  ? [...current, user.id]
                                  : current.filter((id) => id !== user.id)
                              )
                            }
                          />
                          <span>
                            <span className="block font-medium text-slate-900">{user.fullName}</span>
                            <span className="text-slate-500">{user.role} · {user.email}</span>
                          </span>
                        </label>
                      ))}
                    </div>
                    {detail.assignmentOptions.length === 0 && (
                      <p className="text-xs text-slate-500">No active sales users are available to assign.</p>
                    )}
                    <div className="flex justify-end">
                      <Button type="button" size="sm" onClick={() => void saveAssignments()} disabled={savingAssignments}>
                        {savingAssignments ? "Saving..." : "Save Assignments"}
                      </Button>
                    </div>
                  </PanelContent>
                </Panel>
              )}

              <Panel>
                <PanelHeader>
                  <div className="flex items-center justify-between gap-3">
                    <PanelTitle className="text-sm">Property Gallery</PanelTitle>
                    {canWrite && (
                      <label className="cursor-pointer rounded border px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50">
                        {uploadingImages ? "Uploading..." : "Upload images"}
                        <input
                          type="file"
                          className="sr-only"
                          accept="image/jpeg,image/png"
                          multiple
                          disabled={uploadingImages || detail.media.length >= 20}
                          onChange={uploadImages}
                        />
                      </label>
                    )}
                  </div>
                </PanelHeader>
                <PanelContent>
                  {detail.media.length ? (
                    <div className="grid gap-3 grid-cols-2 sm:grid-cols-3 lg:grid-cols-4">
                      {detail.media.map((image, index) => (
                        <div key={image.id} className="overflow-hidden rounded border">
                          <Image
                            src={mediaUrl(detail.id, image.id)}
                            width={640}
                            height={480}
                            unoptimized
                            alt={`${detail.title} gallery image ${index + 1}`}
                            className="aspect-[4/3] w-full object-cover"
                          />
                          {canWrite && (
                            <Button
                              type="button"
                              variant="secondary"
                              size="sm"
                              className="m-2"
                              onClick={() => void deleteImage(image.id)}
                            >
                              Remove image
                            </Button>
                          )}
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs text-slate-500">No gallery images have been uploaded.</p>
                  )}
                  <p className="mt-3 text-[11px] text-slate-500">
                    JPEG or PNG; maximum 5 MB per image and 20 images per property. Images are private tenant data stored in PostgreSQL.
                  </p>
                </PanelContent>
              </Panel>

              <div className="grid gap-4 lg:grid-cols-2">
                <Panel>
                  <PanelHeader><PanelTitle className="text-sm">CRM Leads</PanelTitle></PanelHeader>
                  <PanelContent>
                    {detail.leadInterests.length ? (
                      <div className="space-y-2">
                        {detail.leadInterests.map((interest) => (
                          <div key={interest.id} className="rounded border p-2 text-xs">
                            <p className="font-medium text-slate-900">{interest.lead?.fullName ?? "Lead"}</p>
                            <p className="mt-1 text-slate-500">{interest.notes ?? "No interest note"} · {interest.lead?.status ?? "Unknown status"}</p>
                          </div>
                        ))}
                      </div>
                    ) : <p className="text-xs text-slate-500">No lead interests linked.</p>}
                  </PanelContent>
                </Panel>
                <Panel>
                  <PanelHeader><PanelTitle className="text-sm">Appointments</PanelTitle></PanelHeader>
                  <PanelContent>
                    {detail.appointments.length ? (
                      <div className="space-y-2">
                        {detail.appointments.map((appointment) => (
                          <div key={appointment.id} className="rounded border p-2 text-xs">
                            <p className="font-medium text-slate-900">{appointment.title}</p>
                            <p className="mt-1 text-slate-500">{appointment.status} · {new Date(appointment.startsAt).toLocaleString()}</p>
                          </div>
                        ))}
                      </div>
                    ) : <p className="text-xs text-slate-500">No appointments reference this property.</p>}
                  </PanelContent>
                </Panel>
              </div>

              <Panel>
                <PanelHeader><PanelTitle className="text-sm">Property Activity History</PanelTitle></PanelHeader>
                <PanelContent>
                  {detail.activityHistory.length ? (
                    <div className="space-y-2">
                      {detail.activityHistory.map((activity) => (
                        <div key={activity.id} className="flex items-start justify-between gap-3 rounded border p-2 text-xs">
                          <div>
                            <p className="font-medium text-slate-900">{activity.action}</p>
                            {activity.ipAddress && <p className="text-slate-500">IP: {activity.ipAddress}</p>}
                          </div>
                          <span className="shrink-0 text-slate-500">
                            {new Date(activity.createdAt).toLocaleString()}
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : <p className="text-xs text-slate-500">No property audit activity recorded.</p>}
                </PanelContent>
              </Panel>

            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
