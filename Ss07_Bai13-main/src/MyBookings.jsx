import {useCallback, useEffect, useState} from 'react';

const WEEKDAYS = ['Chủ Nhật', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy'];

function formatDate(isoDate) {
  const [year, month, day] = isoDate.split('-').map(Number);
  const date = new Date(year, month - 1, day);
  const weekday = WEEKDAYS[date.getDay()];
  const dd = String(day).padStart(2, '0');
  const mm = String(month).padStart(2, '0');
  return `${weekday}, ${dd}/${mm}`;
}

export default function MyBookings({onBookRoom}) {
  const [ownerInput, setOwnerInput] = useState('Nam');
  const [currentOwner, setCurrentOwner] = useState('Nam');
  const [bookings, setBookings] = useState([]);
  const [incomingTransfers, setIncomingTransfers] = useState([]);
  const [outgoingTransfers, setOutgoingTransfers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [confirmingId, setConfirmingId] = useState(null);
  const [cancellingId, setCancellingId] = useState(null);
  const [editingId, setEditingId] = useState(null);
  const [savingId, setSavingId] = useState(null);
  const [editStartTime, setEditStartTime] = useState('');
  const [editEndTime, setEditEndTime] = useState('');
  const [editError, setEditError] = useState('');

  const [transferringId, setTransferringId] = useState(null);
  const [recipientName, setRecipientName] = useState('');
  const [transferError, setTransferError] = useState('');
  const [submittingTransferId, setSubmittingTransferId] = useState(null);

  const [confirmRejectId, setConfirmRejectId] = useState(null);
  const [confirmCancelTransferId, setConfirmCancelTransferId] = useState(null);
  const [resolvingTransferId, setResolvingTransferId] = useState(null);

  const loadData = useCallback(async (owner) => {
    setLoading(true);
    setError('');
    try {
      const encoded = encodeURIComponent(owner);
      const [bookingsRes, transfersRes] = await Promise.all([
        fetch(`/api/bookings?owner=${encoded}`),
        fetch(`/api/transfers?owner=${encoded}`),
      ]);
      if (!bookingsRes.ok || !transfersRes.ok) {
        throw new Error('Không tải được danh sách lịch');
      }
      const [bookingsData, transfersData] = await Promise.all([bookingsRes.json(), transfersRes.json()]);
      setBookings(bookingsData);
      setIncomingTransfers(transfersData.incoming || []);
      setOutgoingTransfers(transfersData.outgoing || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData(currentOwner);
  }, [currentOwner, loadData]);

  const handleSwitchOwner = (event) => {
    event.preventDefault();
    const trimmed = ownerInput.trim();
    if (!trimmed) {
      setError('Vui lòng nhập tên người xem lịch.');
      return;
    }
    setNotice('');
    setConfirmingId(null);
    setEditingId(null);
    setTransferringId(null);
    setCurrentOwner(trimmed);
  };

  const cancelBooking = async (id) => {
    setCancellingId(id);
    setError('');
    try {
      const response = await fetch(`/api/bookings/${id}/cancel`, {method: 'PATCH'});
      if (!response.ok) {
        const result = await response.json().catch(() => ({}));
        throw new Error(result.error || 'Không thể hủy lịch');
      }
      setConfirmingId(null);
      await loadData(currentOwner);
    } catch (err) {
      setError(err.message);
    } finally {
      setCancellingId(null);
    }
  };

  const startEditing = (booking) => {
    setConfirmingId(null);
    setTransferringId(null);
    setEditingId(booking.id);
    setEditStartTime(booking.startTime);
    setEditEndTime(booking.endTime);
    setEditError('');
  };

  const cancelEditing = () => {
    setEditingId(null);
    setEditError('');
  };

  const saveTimeChange = async (event, id) => {
    event.preventDefault();
    if (!editStartTime || !editEndTime) {
      setEditError('Vui lòng chọn đầy đủ giờ bắt đầu và giờ kết thúc.');
      return;
    }
    if (editEndTime <= editStartTime) {
      setEditError('Giờ kết thúc phải sau giờ bắt đầu.');
      return;
    }
    setSavingId(id);
    setEditError('');
    try {
      const response = await fetch(`/api/bookings/${id}/reschedule`, {
        method: 'PATCH',
        headers: {'content-type': 'application/json'},
        body: JSON.stringify({startTime: editStartTime, endTime: editEndTime}),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(result.error || 'Không thể đổi giờ');
      }
      setEditingId(null);
      await loadData(currentOwner);
    } catch (err) {
      setEditError(err.message);
    } finally {
      setSavingId(null);
    }
  };

  const startTransfer = (booking) => {
    setConfirmingId(null);
    setEditingId(null);
    setTransferringId(booking.id);
    setRecipientName('');
    setTransferError('');
    setNotice('');
  };

  const submitTransfer = async (event, bookingId) => {
    event.preventDefault();
    const trimmed = recipientName.trim();
    if (!trimmed) {
      setTransferError('Vui lòng nhập tên đồng nghiệp nhận lịch.');
      return;
    }
    setSubmittingTransferId(bookingId);
    setTransferError('');
    try {
      const response = await fetch('/api/transfers', {
        method: 'POST',
        headers: {'content-type': 'application/json'},
        body: JSON.stringify({bookingId, toOwner: trimmed}),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(result.error || 'Không thể gửi yêu cầu chuyển lịch');
      }
      setTransferringId(null);
      setRecipientName('');
      setNotice(
        result.hasConflict
          ? `Đã gửi yêu cầu chuyển lịch cho ${trimmed} (Lưu ý: ${trimmed} đã có lịch trùng giờ tại ${result.conflict.roomName}).`
          : `Đã gửi yêu cầu chuyển lịch cho ${trimmed}.`,
      );
      await loadData(currentOwner);
    } catch (err) {
      setTransferError(err.message);
    } finally {
      setSubmittingTransferId(null);
    }
  };

  const handleTransferAction = async (transferId, action) => {
    setResolvingTransferId(transferId);
    setError('');
    setNotice('');
    try {
      const response = await fetch(`/api/transfers/${transferId}/${action}`, {method: 'PATCH'});
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(result.error || 'Không thể xử lý yêu cầu chuyển lịch');
      }
      setConfirmRejectId(null);
      setConfirmCancelTransferId(null);
      if (action === 'accept') setNotice('Đã nhận lịch thành công.');
      if (action === 'reject') setNotice('Đã từ chối nhận lịch.');
      if (action === 'cancel') setNotice('Đã hủy yêu cầu chuyển lịch.');
      await loadData(currentOwner);
    } catch (err) {
      setError(err.message);
    } finally {
      setResolvingTransferId(null);
    }
  };

  const outgoingByBookingId = new Map(outgoingTransfers.map((t) => [t.bookingId, t]));

  return (
    <section className="my-bookings">
      <form className="owner-switcher" onSubmit={handleSwitchOwner}>
        <label htmlFor="viewer-owner-input">Đang xem với tên:</label>
        <input
          id="viewer-owner-input"
          type="text"
          value={ownerInput}
          onChange={(event) => setOwnerInput(event.target.value)}
          placeholder="Nhập tên (ví dụ: Nam, Hà)"
        />
        <button type="submit" className="btn-primary">
          Xem lịch
        </button>
      </form>

      {error && <p className="error-text">{error}</p>}
      {notice && <p className="notice-text">{notice}</p>}

      {loading ? (
        <p className="status-text">Đang tải lịch đặt phòng...</p>
      ) : (
        <>
          {incomingTransfers.length > 0 && (
            <div className="transfer-section">
              <h2 className="section-heading">Lịch chờ bạn nhận ({incomingTransfers.length})</h2>
              <div className="booking-list">
                {incomingTransfers.map((transfer) => (
                  <article key={transfer.id} className="booking-card transfer-incoming-card">
                    <div className="booking-card-main">
                      <div className="booking-info">
                        <h3 className="booking-title">{transfer.title}</h3>
                        <p className="booking-room">
                          {transfer.roomName} · Chuyển từ <strong>{transfer.fromOwner}</strong>
                        </p>
                        <p className="booking-time">
                          {formatDate(transfer.date)} · {transfer.startTime}–{transfer.endTime}
                        </p>
                        {transfer.hasConflict && transfer.conflict && (
                          <p className="conflict-warning">
                            Cảnh báo trùng giờ: Bạn đã có lịch &ldquo;{transfer.conflict.title}&rdquo; tại{' '}
                            {transfer.conflict.roomName} ({transfer.conflict.startTime}–{transfer.conflict.endTime}).
                          </p>
                        )}
                      </div>
                      <div className="booking-actions">
                        {confirmRejectId === transfer.id ? (
                          <>
                            <button
                              type="button"
                              className="btn-primary"
                              disabled={resolvingTransferId === transfer.id}
                              onClick={() => handleTransferAction(transfer.id, 'reject')}
                            >
                              Chắc chắn từ chối
                            </button>
                            <button
                              type="button"
                              className="btn-secondary"
                              disabled={resolvingTransferId === transfer.id}
                              onClick={() => setConfirmRejectId(null)}
                            >
                              Giữ lại
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              type="button"
                              className="btn-primary"
                              disabled={resolvingTransferId === transfer.id}
                              onClick={() => handleTransferAction(transfer.id, 'accept')}
                            >
                              Nhận lịch
                            </button>
                            <button
                              type="button"
                              className="btn-secondary"
                              disabled={resolvingTransferId === transfer.id}
                              onClick={() => setConfirmRejectId(transfer.id)}
                            >
                              Từ chối
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  </article>
                ))}
              </div>
            </div>
          )}

          {bookings.length === 0 ? (
            <div className="empty-state">
              <p>{currentOwner} chưa có lịch đặt phòng nào.</p>
              <button type="button" className="btn-primary" onClick={onBookRoom}>
                Đặt phòng
              </button>
            </div>
          ) : (
            <div className="booking-list">
              {bookings.map((booking) => {
                const isEditing = editingId === booking.id;
                const isConfirming = confirmingId === booking.id;
                const isTransferring = transferringId === booking.id;
                const outgoing = outgoingByBookingId.get(booking.id);

                return (
                  <article key={booking.id} className="booking-card">
                    <div className="booking-card-main">
                      <div className="booking-info">
                        <h2 className="booking-title">{booking.title}</h2>
                        <p className="booking-room">{booking.roomName}</p>
                        <p className="booking-time">
                          {formatDate(booking.date)} · {booking.startTime}–{booking.endTime}
                        </p>
                        {outgoing && (
                          <p className="transfer-pending-note">
                            Đang chờ <strong>{outgoing.toOwner}</strong> nhận lịch
                            {outgoing.hasConflict ? ' (đồng nghiệp đang có lịch trùng giờ)' : ''}
                          </p>
                        )}
                      </div>
                      <div className="booking-actions">
                        {isConfirming ? (
                          <>
                            <button
                              type="button"
                              className="btn-primary"
                              disabled={cancellingId === booking.id}
                              onClick={() => cancelBooking(booking.id)}
                            >
                              Chắc chắn hủy
                            </button>
                            <button
                              type="button"
                              className="btn-secondary"
                              disabled={cancellingId === booking.id}
                              onClick={() => setConfirmingId(null)}
                            >
                              Giữ lại
                            </button>
                          </>
                        ) : (
                          !isEditing &&
                          !isTransferring && (
                            <>
                              {outgoing ? (
                                confirmCancelTransferId === outgoing.id ? (
                                  <>
                                    <button
                                      type="button"
                                      className="btn-primary"
                                      disabled={resolvingTransferId === outgoing.id}
                                      onClick={() => handleTransferAction(outgoing.id, 'cancel')}
                                    >
                                      Chắc chắn hủy chuyển
                                    </button>
                                    <button
                                      type="button"
                                      className="btn-secondary"
                                      disabled={resolvingTransferId === outgoing.id}
                                      onClick={() => setConfirmCancelTransferId(null)}
                                    >
                                      Đóng
                                    </button>
                                  </>
                                ) : (
                                  <button
                                    type="button"
                                    className="btn-secondary"
                                    onClick={() => setConfirmCancelTransferId(outgoing.id)}
                                  >
                                    Hủy chuyển
                                  </button>
                                )
                              ) : (
                                <button
                                  type="button"
                                  className="btn-secondary"
                                  onClick={() => startTransfer(booking)}
                                >
                                  Chuyển lịch
                                </button>
                              )}
                              <button
                                type="button"
                                className="btn-secondary"
                                onClick={() => startEditing(booking)}
                              >
                                Đổi giờ
                              </button>
                              <button
                                type="button"
                                className="btn-secondary"
                                onClick={() => {
                                  setEditingId(null);
                                  setTransferringId(null);
                                  setEditError('');
                                  setConfirmingId(booking.id);
                                }}
                              >
                                Hủy lịch
                              </button>
                            </>
                          )
                        )}
                      </div>
                    </div>
                    {isEditing && (
                      <form className="booking-edit-form" onSubmit={(event) => saveTimeChange(event, booking.id)}>
                        <div className="booking-edit-fields">
                          <label>
                            Từ
                            <input
                              type="time"
                              value={editStartTime}
                              onChange={(event) => setEditStartTime(event.target.value)}
                            />
                          </label>
                          <label>
                            Đến
                            <input
                              type="time"
                              value={editEndTime}
                              onChange={(event) => setEditEndTime(event.target.value)}
                            />
                          </label>
                        </div>
                        {editError && <p className="booking-edit-error">{editError}</p>}
                        <div className="booking-edit-actions">
                          <button type="submit" className="btn-primary" disabled={savingId === booking.id}>
                            Lưu giờ
                          </button>
                          <button
                            type="button"
                            className="btn-secondary"
                            disabled={savingId === booking.id}
                            onClick={cancelEditing}
                          >
                            Đóng
                          </button>
                        </div>
                      </form>
                    )}
                    {isTransferring && (
                      <form className="booking-edit-form" onSubmit={(event) => submitTransfer(event, booking.id)}>
                        <label>
                          Tên đồng nghiệp nhận lịch
                          <input
                            type="text"
                            value={recipientName}
                            onChange={(event) => setRecipientName(event.target.value)}
                            placeholder="Nhập tên đồng nghiệp (ví dụ: Hà)"
                          />
                        </label>
                        {transferError && <p className="booking-edit-error">{transferError}</p>}
                        <div className="booking-edit-actions">
                          <button
                            type="submit"
                            className="btn-primary"
                            disabled={submittingTransferId === booking.id}
                          >
                            Xác nhận chuyển
                          </button>
                          <button
                            type="button"
                            className="btn-secondary"
                            disabled={submittingTransferId === booking.id}
                            onClick={() => {
                              setTransferringId(null);
                              setTransferError('');
                            }}
                          >
                            Đóng
                          </button>
                        </div>
                      </form>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </>
      )}
    </section>
  );
}
