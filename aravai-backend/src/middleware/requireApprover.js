const { canApprove } = require('../utils/approvalAssignments');
const AppError = require('../utils/AppError');

module.exports = (stepKey) => async (req, res, next) => {
  try {
    if (!(await canApprove(req.user, stepKey))) {
      throw new AppError(`You are not an approver for ${stepKey}`, 403);
    }
    next();
  } catch (e) { next(e); }
};