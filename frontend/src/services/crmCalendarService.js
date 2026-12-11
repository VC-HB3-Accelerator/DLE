/**
 * Copyright (c) 2024-2026 Тарабанов Александр Викторович
 * All rights reserved.
 */

import api from '@/api/axios';

export default {
  async listEvents({ from, to, contactId } = {}) {
    const { data } = await api.get('/crm-calendar/events', {
      withCredentials: true,
      params: {
        from,
        to,
        ...(contactId != null && contactId !== '' ? { contactId } : {}),
      },
    });
    return data;
  },
  async listAgendaContacts({ from, to } = {}) {
    const { data } = await api.get('/crm-calendar/agenda-contacts', {
      withCredentials: true,
      params: { from, to },
    });
    return data;
  },
  async listUpcomingReminders({ from, to } = {}) {
    const { data } = await api.get('/crm-calendar/upcoming-reminders', {
      withCredentials: true,
      params: { from, to },
    });
    return data;
  },
  async createEvent(payload) {
    const { data } = await api.post('/crm-calendar/events', payload, { withCredentials: true });
    return data;
  },
  async updateEvent(id, payload) {
    const { data } = await api.put(`/crm-calendar/events/${id}`, payload, { withCredentials: true });
    return data;
  },
  async deleteEvent(id) {
    const { data } = await api.delete(`/crm-calendar/events/${id}`, { withCredentials: true });
    return data;
  },
};
